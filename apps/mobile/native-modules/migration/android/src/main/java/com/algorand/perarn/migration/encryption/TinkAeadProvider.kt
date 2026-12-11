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
package com.algorand.perarn.migration.encryption

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import com.algorand.perarn.migration.bridge.BridgeReadFailure
import com.algorand.perarn.migration.bridge.LegacyMigrationConstants
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.failedRead
import com.algorand.perarn.migration.fixtures.FixturesTinkAead
import com.google.crypto.tink.Aead
import com.google.crypto.tink.BinaryKeysetReader
import com.google.crypto.tink.InsecureSecretKeyAccess
import com.google.crypto.tink.KeysetHandle
import com.google.crypto.tink.LegacyKeysetSerialization
import com.google.crypto.tink.aead.AeadConfig
import com.google.crypto.tink.integration.android.AndroidKeystoreKmsClient
import com.google.crypto.tink.shaded.protobuf.InvalidProtocolBufferException
import com.google.crypto.tink.subtle.Hex

internal object TinkAeadProvider {

    /**
     * Reads Pera 6's keyset and never creates one. `AndroidKeysetManager.Builder.build()` generates a
     * master key and writes a fresh keyset when the pref is absent, which would change Pera 6 state, so the
     * pref is parsed here exactly as Tink does: a Keystore-wrapped keyset, else a cleartext one.
     */
    fun openExisting(context: Context): LegacyRead<Aead> {
        return try {
            AeadConfig.register()
            val prefs = context.getSharedPreferences(
                LegacyMigrationConstants.TINK_KEYSET_PREFS_FILE,
                Context.MODE_PRIVATE,
            )
            val storedHex: String? = try {
                prefs.getString(LegacyMigrationConstants.TINK_KEYSET_NAME, null)
            } catch (_: ClassCastException) {
                return failedRead(PLACE, BridgeReadFailure.CORRUPT)
            }
            val hex = storedHex ?: return LegacyRead.Absent
            val bytes = try {
                Hex.decode(hex)
            } catch (_: IllegalArgumentException) {
                return failedRead(PLACE, BridgeReadFailure.CORRUPT)
            }
            LegacyRead.Read(parseKeyset(bytes).getPrimitive(Aead::class.java))
        } catch (_: InvalidProtocolBufferException) {
            failedRead(PLACE, BridgeReadFailure.CORRUPT)
        } catch (e: Exception) {
            failedRead(PLACE, e)
        }
    }

    /**
     * Decrypts a base64 Tink ciphertext stored in a preference. The keyset opens only once something is
     * stored, so a device with neither the PIN nor the blob never touches Tink.
     */
    fun decryptPref(prefs: SharedPreferences, key: String, aead: Lazy<LegacyRead<Aead>>): LegacyRead<ByteArray> {
        if (!prefs.contains(key)) return LegacyRead.Absent
        val stored: String? = try {
            prefs.getString(key, null)
        } catch (_: ClassCastException) {
            return failedRead(key, BridgeReadFailure.CORRUPT)
        }
        if (stored == null) return LegacyRead.Absent
        if (stored.isEmpty()) return failedRead(key, BridgeReadFailure.CORRUPT)
        val ciphertext = try {
            Base64.decode(stored, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return failedRead(key, BridgeReadFailure.CORRUPT)
        }
        val primitive = when (val opened = aead.value) {
            is LegacyRead.Read -> opened.value
            is LegacyRead.Absent -> return failedRead(key, BridgeReadFailure.UNDECRYPTABLE)
            is LegacyRead.Failed -> return failedRead(key, opened.reason)
        }
        return try {
            LegacyRead.Read(primitive.decrypt(ciphertext, null))
        } catch (e: Exception) {
            failedRead(key, e)
        }
    }

    /** Creates the keyset and master key when they are missing; only the simulator may write Pera 6 state. */
    fun openForFixtures(context: Context): Aead = FixturesTinkAead.open(context)

    // When the master key or the decryption fails the keyset may be stored in cleartext; if that fails too, the first failure is the one that counts.
    private fun parseKeyset(bytes: ByteArray): KeysetHandle {
        val firstFailure: Exception = try {
            val master = AndroidKeystoreKmsClient().getAead(LegacyMigrationConstants.KEYSTORE_MASTER_KEY_URI)
            return LegacyKeysetSerialization.parseEncryptedKeyset(BinaryKeysetReader.withBytes(bytes), master, ByteArray(0))
        } catch (e: Exception) {
            e
        }
        try {
            return LegacyKeysetSerialization.parseKeyset(BinaryKeysetReader.withBytes(bytes), InsecureSecretKeyAccess.get())
        } catch (_: Exception) {
            throw firstFailure
        }
    }

    private const val PLACE = "tink keyset"
}
