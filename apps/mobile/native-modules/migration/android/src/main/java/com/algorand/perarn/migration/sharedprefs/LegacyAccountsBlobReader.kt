/*
 * Copyright 2022-2026 Pera Wallet, LDA
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License
 */
package com.algorand.perarn.migration.sharedprefs

import android.content.SharedPreferences
import com.algorand.perarn.migration.bridge.BridgeReadFailure
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.failedRead
import com.algorand.perarn.migration.database.ReadRows
import com.algorand.perarn.migration.encryption.TinkAeadProvider
import com.google.crypto.tink.Aead
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal sealed interface PreSixxAccountRow {
    val address: String
    val name: String
    val isBackedUp: Boolean
    val index: Int

    data class Standard(
        override val address: String,
        override val name: String,
        override val isBackedUp: Boolean,
        override val index: Int,
        val secretKey: LegacyRead<ByteArray>,
    ) : PreSixxAccountRow

    data class Ledger(
        override val address: String,
        override val name: String,
        override val isBackedUp: Boolean,
        override val index: Int,
        val bluetoothAddress: String,
        val bluetoothName: String?,
        val positionInLedger: Int,
    ) : PreSixxAccountRow

    data class Watch(
        override val address: String,
        override val name: String,
        override val isBackedUp: Boolean,
        override val index: Int,
    ) : PreSixxAccountRow
}

internal class LegacyAccountsBlobReader(
    private val prefs: SharedPreferences,
    private val aead: Lazy<LegacyRead<Aead>>,
) {

    // An entry that does not parse is skipped and counted, so a partly readable blob reports what it lost.
    fun read(): LegacyRead<ReadRows<PreSixxAccountRow>> {
        val plaintext = TinkAeadProvider.decryptPref(prefs, KEY_ALGORAND_ACCOUNTS, aead)
        return when (plaintext) {
            is LegacyRead.Absent -> LegacyRead.Absent
            is LegacyRead.Failed -> plaintext
            is LegacyRead.Read -> try {
                parseBlob(plaintext.value)
            } finally {
                plaintext.value.fill(0)
            }
        }
    }

    private fun parseBlob(plaintext: ByteArray): LegacyRead<ReadRows<PreSixxAccountRow>> {
        val arr = try {
            JSONArray(String(plaintext, Charsets.UTF_8))
        } catch (_: JSONException) {
            return failedRead(KEY_ALGORAND_ACCOUNTS, BridgeReadFailure.CORRUPT)
        }
        val rows = ArrayList<PreSixxAccountRow>(arr.length())
        var skipped = 0
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i)
            val row = if (obj == null) null else parseAccountOrNull(obj)
            if (row == null) skipped += 1 else rows += row
        }
        return LegacyRead.Read(ReadRows(rows, skipped))
    }

    private fun parseAccountOrNull(obj: JSONObject): PreSixxAccountRow? = try {
        parseAccount(obj)
    } catch (_: Exception) { // allow-swallow: an unparseable row is counted in `skipped`, which the payload reports
        null
    }

    private fun parseAccount(obj: JSONObject): PreSixxAccountRow? {
        val address = obj.optStringOrNull("publicKey")
        if (address == null || !ADDRESS_RE.matches(address)) return null

        val name = obj.optStringOrNull("accountName").orEmpty()
        val isBackedUp = if (obj.has("isBackedUp")) obj.optBoolean("isBackedUp", true) else true
        val index = when {
            !obj.has("index") || obj.isNull("index") -> -1
            else -> obj.optString("index", "").toIntOrNull() ?: -1
        }

        val type = obj.optStringOrNull("type")

        return when (type) {
            "STANDARD" -> PreSixxAccountRow.Standard(
                address, name, isBackedUp, index,
                secretKey = readNestedSecretKey(obj, "detail"),
            )
            "LEDGER" -> parseLedger(address, name, isBackedUp, index, obj.optJSONObject("detail"))
            // REKEYED collapses to Standard; rekey relationship is chain-derived.
            "REKEYED" -> PreSixxAccountRow.Standard(
                address, name, isBackedUp, index,
                secretKey = readNestedSecretKey(obj, "detail"),
            )
            "REKEYED_AUTH" -> parseRekeyedAuth(address, name, isBackedUp, index, obj.optJSONObject("detail"))
            "WATCH" -> PreSixxAccountRow.Watch(address, name, isBackedUp, index)
            // Missing/unknown type → pre-3.0.2 fallback: root-level secretKey.
            else -> readSecretKey(obj, "secretKey").let { secretKey ->
                if (secretKey is LegacyRead.Absent) {
                    null
                } else {
                    PreSixxAccountRow.Standard(address, name, isBackedUp, index, secretKey = secretKey)
                }
            }
        }
    }

    private fun parseLedger(
        address: String,
        name: String,
        isBackedUp: Boolean,
        index: Int,
        detail: JSONObject?,
    ): PreSixxAccountRow.Ledger? {
        val bluetoothAddress = detail?.optStringOrNull("bluetoothAddress") ?: return null
        return PreSixxAccountRow.Ledger(
            address = address,
            name = name,
            isBackedUp = isBackedUp,
            index = index,
            bluetoothAddress = bluetoothAddress,
            bluetoothName = detail.optStringOrNull("bluetoothName"),
            positionInLedger = detail.optInt("positionInLedger", 0),
        )
    }

    private fun parseRekeyedAuth(
        address: String,
        name: String,
        isBackedUp: Boolean,
        index: Int,
        detail: JSONObject?,
    ): PreSixxAccountRow? {
        if (detail == null) return null
        return when (detail.optStringOrNull("authDetailType")) {
            "STANDARD" -> PreSixxAccountRow.Standard(
                address, name, isBackedUp, index,
                secretKey = readNestedSecretKey(detail, "authDetail"),
            )
            "LEDGER" -> parseLedger(address, name, isBackedUp, index, detail.optJSONObject("authDetail"))
            else -> null
        }
    }

    // A missing or null container is `Absent`; one that is present but not an object is `corrupt`, never a keyless account.
    private fun readNestedSecretKey(parent: JSONObject, container: String): LegacyRead<ByteArray> {
        if (!parent.has(container) || parent.isNull(container)) return LegacyRead.Absent
        val nested = parent.optJSONObject(container)
            ?: return failedRead("$KEY_ALGORAND_ACCOUNTS.$container", BridgeReadFailure.CORRUPT)
        return readSecretKey(nested, "secretKey")
    }

    // No key field is `Absent`; a key that is not an array of integers is `corrupt`.
    private fun readSecretKey(obj: JSONObject, key: String): LegacyRead<ByteArray> {
        if (!obj.has(key) || obj.isNull(key)) return LegacyRead.Absent
        val arr = obj.optJSONArray(key) ?: return failedRead("$KEY_ALGORAND_ACCOUNTS.$key", BridgeReadFailure.CORRUPT)
        return try {
            LegacyRead.Read(ByteArray(arr.length()) { (arr.getInt(it) and 0xFF).toByte() })
        } catch (_: JSONException) {
            failedRead("$KEY_ALGORAND_ACCOUNTS.$key", BridgeReadFailure.CORRUPT)
        }
    }

    private fun JSONObject.optStringOrNull(key: String): String? {
        if (!has(key) || isNull(key)) return null
        return optString(key, "").ifEmpty { null }
    }

    private companion object {
        const val KEY_ALGORAND_ACCOUNTS = "algorand_accounts"
        val ADDRESS_RE = Regex("^[A-Z2-7]{58}$")
    }
}
