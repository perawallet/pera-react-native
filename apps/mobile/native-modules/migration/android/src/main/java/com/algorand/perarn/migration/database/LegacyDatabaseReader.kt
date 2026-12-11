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
import com.algorand.perarn.migration.bridge.LegacyMigrationConstants
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.failedRead
import com.algorand.perarn.migration.encryption.AesKeystoreDecryptor

/** One Pera 6 database file and the schema version it was read at (after any replay). */
internal data class DatabaseRead(val dbName: String, val schemaVersion: LegacyRead<Int>)

internal class LegacyDatabaseReader(private val context: Context) {
    private val decryptor = AesKeystoreDecryptor()
    private val coordinator = SchemaMigrationCoordinator(context)

    val accounts = AccountsReader(coordinator, decryptor)
    val contacts = ContactsReader(coordinator)
    val notifications = NotificationsReader(coordinator)
    val walletConnect = WalletConnectReader(context, coordinator)
    val passkeys = PasskeysReader(context)
    val customInfo = CustomInfoReader(coordinator)

    fun replayResults(): Map<String, ReplayResult> = coordinator.snapshot()

    fun openStatus(dbName: String): LegacyRead<Int> = when (dbName) {
        LegacyMigrationConstants.ADDRESS_DB_NAME -> coordinator.resolve(AddressDbMigrations.PLAN).toSchemaRead()
        LegacyMigrationConstants.PERA_DB_NAME -> coordinator.resolve(PeraDbMigrations.PLAN).toSchemaRead()
        LegacyMigrationConstants.ALGORAND_DB_NAME -> coordinator.resolve(AlgorandDbMigrations.PLAN).toSchemaRead()
        else -> unplannedOpenStatus(dbName)
    }

    // passkey_db and pera-wc-v2-db are read in place, with no schema to replay.
    private fun unplannedOpenStatus(dbName: String): LegacyRead<Int> {
        val file = context.getDatabasePath(dbName)
        if (!file.exists()) return LegacyRead.Absent
        return SchemaMigrationReplay.readUserVersion(file).fold(
            onSuccess = { version -> LegacyRead.Read(version) },
            onFailure = { cause -> failedRead(dbName, cause) },
        )
    }

    fun cleanupCacheCopies() {
        coordinator.cleanup()
    }
}
