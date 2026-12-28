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
package com.algorand.perarn.migration.builder

import android.content.Context
import com.algorand.perarn.migration.bridge.LegacyMigrationConstants
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.combineCount
import com.algorand.perarn.migration.bridge.combineDatabaseRead
import com.algorand.perarn.migration.bridge.map
import com.algorand.perarn.migration.bridge.putCountRead
import com.algorand.perarn.migration.bridge.valueOrNull
import com.algorand.perarn.migration.database.DatabaseRead
import com.algorand.perarn.migration.database.LegacyDatabaseReader
import com.algorand.perarn.migration.database.ReadRows
import com.algorand.perarn.migration.sharedprefs.SharedPrefsReader
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap

internal data class SkippedAccountRows(
    val addressDatabase: Int,
    val hdSeeds: Int,
    val preSixxBlob: Int,
)

private fun <Row> LegacyRead<ReadRows<Row>>.rowsOrEmpty(): List<Row> = valueOrNull()?.rows.orEmpty() // allow-swallow: every read's status travels in `reads` and `databases`, so JS sees a failed read

private fun LegacyRead<ReadRows<*>>.skippedOrZero(): Int = valueOrNull()?.skipped ?: 0

private fun LegacyRead<ReadRows<*>>.rowCount(): LegacyRead<Int> = map { it.rows.size }

internal class LegacyDataBuilder(private val context: Context) {

    // Never throws for a read that could not be made: it is a `failed` entry in the payload, which JS decides on.
    fun build(): WritableMap {
        val sharedPrefs = SharedPrefsReader(context)
        val prefsResult = sharedPrefs.read()
        val preSixxRead = sharedPrefs.accountsBlob.read()
        val dbReader = LegacyDatabaseReader(context)
        try {
            val hdSeedsRead = dbReader.accounts.readHdSeeds()
            val hdKeysRead = dbReader.accounts.readHdKeys()
            val algo25Read = dbReader.accounts.readAlgo25()
            val noAuthRead = dbReader.accounts.readNoAuthAddresses()
            val ledgerRead = dbReader.accounts.readLedgerBle()
            val jointsRead = dbReader.accounts.readJointAccounts()
            val customInfoRead = dbReader.customInfo.readAccountInfo()
            val customHdSeedInfoRead = dbReader.customInfo.readHdSeedInfo()
            val contactsRead = dbReader.contacts.readContacts()
            val notificationFiltersRead = dbReader.notifications.readNotificationFilters()
            val wcV1Read = dbReader.walletConnect.readV1Sessions()
            val wcV2Read = dbReader.walletConnect.readV2Sessions()
            val passkeysRead = dbReader.passkeys.readPasskeys()

            val hdKeyRows = hdKeysRead.rowsOrEmpty()
            val composedAccounts = composeAccounts(
                hdKeys = hdKeyRows.associateBy { it.address },
                algo25 = algo25Read.rowsOrEmpty().associateBy { it.address },
                noAuth = noAuthRead.rowsOrEmpty().toSet(),
                ledgerBle = ledgerRead.rowsOrEmpty().associateBy { it.address },
                joints = jointsRead.rowsOrEmpty(),
                customInfo = customInfoRead.valueOrNull().orEmpty(), // allow-swallow: its status travels in `databases`
                preSixxAccounts = preSixxRead.rowsOrEmpty(),
            )
            val accountsArray = composedAccounts.accounts

            val hdWalletsArray = composeHdWalletsArray(
                hdSeeds = hdSeedsRead.rowsOrEmpty(),
                hdKeysBySeed = hdKeyRows.groupBy { it.seedId },
                customHdSeedInfo = customHdSeedInfoRead.valueOrNull().orEmpty(), // allow-swallow: its status travels in `databases`
            )

            val addressDbAccountReads = listOf(hdKeysRead, algo25Read, noAuthRead, ledgerRead, jointsRead)
            // Pera 6 imported the pre-6 blob into address_database on upgrade, so once that holds accounts a
            // stale or undecryptable blob must not hold back the import; JS keeps the wipe back instead.
            val addressDbHoldsAccounts = addressDbAccountReads.any { it.rowsOrEmpty().isNotEmpty() }
            val accountsCount = combineCount(
                listOf<LegacyRead<*>>(hdSeedsRead) + addressDbAccountReads +
                    if (addressDbHoldsAccounts) emptyList() else listOf(preSixxRead),
                accountsArray.size(),
            )
            val databases = LegacyMigrationConstants.LEGACY_DATABASE_FILES.map { dbName ->
                val tableReads: List<LegacyRead<*>> = when (dbName) {
                    LegacyMigrationConstants.ADDRESS_DB_NAME ->
                        listOf(hdSeedsRead, hdKeysRead, algo25Read, noAuthRead, ledgerRead, jointsRead)
                    LegacyMigrationConstants.PERA_DB_NAME -> listOf(customInfoRead, customHdSeedInfoRead)
                    LegacyMigrationConstants.ALGORAND_DB_NAME -> listOf(contactsRead, notificationFiltersRead, wcV1Read)
                    LegacyMigrationConstants.PASSKEY_DB_NAME -> listOf(passkeysRead)
                    LegacyMigrationConstants.WALLET_CONNECT_V2_DB_NAME -> listOf(wcV2Read)
                    else -> emptyList()
                }
                DatabaseRead(dbName, combineDatabaseRead(dbReader.openStatus(dbName), tableReads))
            }

            val out = Arguments.createMap()
            out.putInt("schemaVersion", LegacyMigrationConstants.SCHEMA_VERSION)
            out.putString("sourcePlatform", "android")
            out.putMap("preferences", prefsResult.preferences)
            out.putMap("auth", prefsResult.auth)
            out.putArray("accounts", accountsArray)
            out.putArray("hdWallets", hdWalletsArray)
            out.putArray("contacts", contactsRead.rowsOrEmpty().toContactsArray())
            out.putArray("notificationFilters", notificationFiltersRead.rowsOrEmpty().toNotificationFiltersArray())
            out.putArray("walletConnectV1", wcV1Read.rowsOrEmpty().toWalletConnectV1Array())
            out.putArray("walletConnectV2", wcV2Read.rowsOrEmpty().toWalletConnectV2Array())
            out.putArray("passkeys", passkeysRead.rowsOrEmpty().toPasskeysArray())
            out.putMap("deviceIdentifiers", prefsResult.deviceIdentifiers)
            out.putMap("tooltipPreferences", prefsResult.tooltips)
            out.putMap("dismissedBanners", prefsResult.dismissedBanners)
            out.putMap("schemaReplayResults", composeSchemaReplayResults(dbReader.replayResults()))
            out.putMap(
                "reads",
                buildReads(
                    accounts = accountsCount,
                    contacts = contactsRead,
                    passkeys = passkeysRead,
                    wcV1 = wcV1Read,
                    databases = databases,
                    preSixx = preSixxRead,
                    notificationFilters = notificationFiltersRead,
                    skipped = SkippedAccountRows(
                        addressDatabase = hdKeysRead.skippedOrZero() + algo25Read.skippedOrZero() +
                            noAuthRead.skippedOrZero() + ledgerRead.skippedOrZero() + jointsRead.skippedOrZero(),
                        hdSeeds = hdSeedsRead.skippedOrZero(),
                        preSixxBlob = preSixxRead.skippedOrZero() + composedAccounts.unusedPreSixxKeys,
                    ),
                ),
            )
            return out
        } finally {
            dbReader.cleanupCacheCopies()
        }
    }

    // storeCandidates and selectedStore are iOS concepts: the Android reader has one store per database file.
    private fun buildReads(
        accounts: LegacyRead<Int>,
        contacts: LegacyRead<ReadRows<*>>,
        passkeys: LegacyRead<ReadRows<*>>,
        wcV1: LegacyRead<ReadRows<*>>,
        databases: List<DatabaseRead>,
        preSixx: LegacyRead<ReadRows<*>>,
        notificationFilters: LegacyRead<ReadRows<*>>,
        skipped: SkippedAccountRows,
    ): WritableMap {
        val reads = Arguments.createMap()
        reads.putArray("storeCandidates", Arguments.createArray())
        reads.putNull("selectedStore")
        reads.putCountRead("accounts", accounts)
        reads.putCountRead("contacts", contacts.rowCount())
        reads.putCountRead("passkeys", passkeys.rowCount())
        reads.putCountRead("walletConnectV1", wcV1.rowCount())
        reads.putCountRead("walletConnectHistory", LegacyRead.Absent)
        reads.putMap(
            "skippedRows",
            Arguments.createMap().apply {
                putInt("contacts", contacts.skippedOrZero())
                putInt("passkeys", passkeys.skippedOrZero())
                putInt("walletConnectV1", wcV1.skippedOrZero())
            },
        )
        val android = Arguments.createMap()
        android.putArray("databases", composeDatabaseReads(databases))
        android.putCountRead("preSixxAccounts", preSixx.rowCount())
        android.putCountRead("notificationFilters", notificationFilters.rowCount())
        android.putMap(
            "skippedAccountRows",
            Arguments.createMap().apply {
                putInt("addressDatabase", skipped.addressDatabase)
                putInt("hdSeeds", skipped.hdSeeds)
                putInt("preSixxBlob", skipped.preSixxBlob)
            },
        )
        reads.putMap("android", android)
        return reads
    }
}
