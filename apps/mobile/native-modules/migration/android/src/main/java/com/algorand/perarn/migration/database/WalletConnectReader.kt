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
package com.algorand.perarn.migration.database

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.algorand.perarn.migration.bridge.BridgeReadFailure
import com.algorand.perarn.migration.bridge.LegacyMigrationConstants
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.LegacyReadLog
import com.algorand.perarn.migration.bridge.failedRead
import com.algorand.perarn.migration.bridge.valueOrNull
import java.io.File
import org.json.JSONException
import org.json.JSONObject

internal data class WalletConnectV1SessionRow(
    val id: String,
    val peerMetaJson: String,
    val sessionMetaJson: String,
    val dateTimestampMs: Long,
    val isConnected: Boolean,
    val isSubscribed: Boolean,
    val fallbackBrowserGroupResponse: String?,
    val connectedAccounts: List<String>,
    val clientId: String? = null,
    val peerId: String? = null,
    val handshakeId: Long? = null,
    val currentKey: String? = null,
    val approvedAccounts: List<String>? = null,
    val chainId: Int? = null,
)

internal data class WalletConnectV2SessionRow(
    val topic: String,
    val dateTimestampMs: Long,
    val isSubscribed: Boolean,
    val fallbackBrowserGroupResponse: String?,
)

internal data class WcSessionStoreState(
    val clientId: String?,
    val peerId: String?,
    val handshakeId: Long?,
    val currentKey: String?,
    val approvedAccounts: List<String>?,
    val chainId: Int?,
)

private fun JSONObject.optNonEmptyString(key: String): String? =
    if (isNull(key)) null else optString(key).takeIf { it.isNotEmpty() && it != "null" }

// A session without its state arrives with none of the fields it needs to reconnect, and JS skips and counts it. The
// file never repairs itself, so a broken topic, or a file that does not parse, costs only its own sessions.
private fun readSessionStore(context: Context): LegacyRead<Map<String, WcSessionStoreState>> {
    val file = File(context.cacheDir, LegacyMigrationConstants.WC_SESSION_STORE_FILE_NAME)
    if (!file.exists()) return LegacyRead.Absent
    val place = LegacyMigrationConstants.WC_SESSION_STORE_FILE_NAME
    return try {
        val root = JSONObject(file.readText())
        val out = HashMap<String, WcSessionStoreState>()
        for (topic in root.keys()) {
            val state = root.optJSONObject(topic)
            if (state == null) {
                LegacyReadLog.failed(place, BridgeReadFailure.CORRUPT)
                continue
            }
            val clientData = state.optJSONObject("clientData")
            val peerData = state.optJSONObject("peerData")
            val approved = state.optJSONArray("approvedAccounts")?.let { arr ->
                (0 until arr.length()).mapNotNull { i ->
                    if (arr.isNull(i)) null else arr.optString(i).takeIf { it.isNotEmpty() && it != "null" }
                }
            }
            out[topic] = WcSessionStoreState(
                clientId = clientData?.optNonEmptyString("id"),
                peerId = peerData?.optNonEmptyString("id"),
                handshakeId = if (state.isNull("handshakeId")) null else state.optLong("handshakeId"),
                currentKey = state.optNonEmptyString("currentKey"),
                approvedAccounts = approved,
                chainId = if (state.isNull("chainId")) null else state.optInt("chainId"),
            )
        }
        LegacyRead.Read(out)
    } catch (_: JSONException) { // allow-swallow: every session then arrives without its state, which JS skips and counts
        LegacyReadLog.failed(place, BridgeReadFailure.CORRUPT)
        LegacyRead.Read(emptyMap())
    } catch (e: Exception) {
        failedRead(place, e)
    }
}

private fun parseHandshakeTopic(sessionMetaJson: String): String? = try {
    JSONObject(sessionMetaJson).optString("topic").takeIf { it.isNotEmpty() }
} catch (_: JSONException) {
    null
}

internal class WalletConnectReader(
    private val context: Context,
    private val coordinator: SchemaMigrationCoordinator,
) {

    fun readV1Sessions(): LegacyRead<ReadRows<WalletConnectV1SessionRow>> =
        openLegacyDatabaseReadOnly(coordinator, AlgorandDbMigrations.PLAN) { db ->
            val sessionsRead = db.readRows<WalletConnectV1SessionRow>(
                "WalletConnectSessionEntity",
                "SELECT id, peer_meta, wc_session, date_time_stamp, is_connected, " +
                    "is_subscribed, fallback_browser_group_response FROM WalletConnectSessionEntity",
            ) { c ->
                WalletConnectV1SessionRow(
                    id = c.optLong("id")?.toString() ?: return@readRows null,
                    peerMetaJson = c.optString("peer_meta").orEmpty(),
                    sessionMetaJson = c.optString("wc_session").orEmpty(),
                    dateTimestampMs = c.optLong("date_time_stamp") ?: 0L,
                    isConnected = c.optInt("is_connected") != 0,
                    isSubscribed = c.optInt("is_subscribed") != 0,
                    fallbackBrowserGroupResponse = c.optString("fallback_browser_group_response"),
                    connectedAccounts = emptyList(),
                )
            }
            when (sessionsRead) {
                is LegacyRead.Absent -> LegacyRead.Absent
                is LegacyRead.Failed -> sessionsRead
                is LegacyRead.Read -> {
                    val storeRead = readSessionStore(context)
                    if (storeRead is LegacyRead.Failed) {
                        storeRead
                    } else {
                        val states = storeRead.valueOrNull().orEmpty() // allow-swallow: a failed store read returned above; an absent store means no handshake states
                        val sessions = sessionsRead.value.rows.map { session ->
                            val state = parseHandshakeTopic(session.sessionMetaJson)?.let { states[it] }
                            session.copy(
                                connectedAccounts = readConnectedAccounts(db, session.id),
                                clientId = state?.clientId,
                                peerId = state?.peerId,
                                handshakeId = state?.handshakeId,
                                currentKey = state?.currentKey,
                                approvedAccounts = state?.approvedAccounts,
                                chainId = state?.chainId,
                            )
                        }
                        LegacyRead.Read(ReadRows(sessions, sessionsRead.value.skipped))
                    }
                }
            }
        }

    fun readV2Sessions(): LegacyRead<ReadRows<WalletConnectV2SessionRow>> =
        context.openLegacyDatabaseReadOnly(LegacyMigrationConstants.WALLET_CONNECT_V2_DB_NAME) { db ->
            db.readRows<WalletConnectV2SessionRow>(
                "WalletConnectV2SessionEntity",
                "SELECT topic, date_time_stamp, is_subscribed, fallback_browser_group_response " +
                    "FROM WalletConnectV2SessionEntity",
            ) { c ->
                WalletConnectV2SessionRow(
                    topic = c.optString("topic") ?: return@readRows null,
                    dateTimestampMs = c.optLong("date_time_stamp") ?: 0L,
                    isSubscribed = c.optInt("is_subscribed") != 0,
                    fallbackBrowserGroupResponse = c.optString("fallback_browser_group_response"),
                )
            }
        }

    // session_id is bound as String; SQLite INTEGER affinity coerces the TEXT param to INTEGER for comparison.
    private fun readConnectedAccounts(db: SQLiteDatabase, sessionId: String): List<String> {
        val out = ArrayList<String>()
        db.rawQuery(
            "SELECT connected_account_address FROM WalletConnectSessionAccountEntity " +
                "WHERE session_id = ?",
            arrayOf(sessionId),
        ).use { c ->
            while (c.moveToNext()) {
                c.optString("connected_account_address")?.let { out += it }
            }
        }
        return out
    }
}
