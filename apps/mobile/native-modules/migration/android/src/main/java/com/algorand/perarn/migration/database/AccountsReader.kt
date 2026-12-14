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

import com.algorand.perarn.migration.accounts.LegacySecretRef
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.valueOrNull
import com.algorand.perarn.migration.encryption.AesKeystoreDecryptor

internal data class HdSeedRow(
    val seedId: String,
    val entropy: LegacyRead<ByteArray>,
)

internal data class HdKeyRow(
    val address: String,
    val seedId: String,
    val account: Int,
    val change: Int,
    val keyIndex: Int,
    val derivationType: Int,
    val privateKey: LegacyRead<ByteArray>,
)

internal data class Algo25Row(
    val address: String,
    val secretKey: LegacyRead<ByteArray>,
)

internal data class LedgerBleRow(
    val address: String,
    val bluetoothAddress: String,
    val bluetoothName: String?,
    val positionInLedger: Int,
)

internal data class JointAccountRow(
    val address: String,
    val threshold: Int,
    val version: Int,
    val participants: List<String>,
)

private data class JointParticipantRow(
    val jointAddress: String,
    val index: Int,
    val address: String,
)

internal class AccountsReader(
    private val coordinator: SchemaMigrationCoordinator,
    private val decryptor: AesKeystoreDecryptor,
) {

    fun readHdSeeds(): LegacyRead<ReadRows<HdSeedRow>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            db.readRows<HdSeedRow>(
                "hd_seeds",
                "SELECT $COLUMN_SEED_ID, $COLUMN_ENCRYPTED_ENTROPY FROM hd_seeds",
            ) { c ->
                val seedId = c.optInt(COLUMN_SEED_ID)?.toString() ?: return@readRows null
                HdSeedRow(
                    seedId = seedId,
                    entropy = decryptor.decrypt(
                        c.optBlob(COLUMN_ENCRYPTED_ENTROPY),
                        "hd_seeds.$COLUMN_ENCRYPTED_ENTROPY",
                    ),
                )
            }
        }

    fun readHdKeys(): LegacyRead<ReadRows<HdKeyRow>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            db.readRows<HdKeyRow>(
                "hd_keys",
                "SELECT $COLUMN_ALGO_ADDRESS, $COLUMN_ENCRYPTED_PRIVATE_KEY, $COLUMN_SEED_ID, $COLUMN_ACCOUNT, $COLUMN_CHANGE, " +
                    "$COLUMN_KEY_INDEX, $COLUMN_DERIVATION_TYPE FROM hd_keys",
            ) { c ->
                val address = c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null
                val seedId = c.optInt(COLUMN_SEED_ID)?.toString() ?: return@readRows null
                HdKeyRow(
                    address = address,
                    seedId = seedId,
                    account = c.optInt(COLUMN_ACCOUNT) ?: 0,
                    change = c.optInt(COLUMN_CHANGE) ?: 0,
                    keyIndex = c.optInt(COLUMN_KEY_INDEX) ?: 0,
                    derivationType = c.optInt(COLUMN_DERIVATION_TYPE) ?: 0,
                    privateKey = decryptor.decrypt(
                        c.optBlob(COLUMN_ENCRYPTED_PRIVATE_KEY),
                        "hd_keys.$COLUMN_ENCRYPTED_PRIVATE_KEY",
                    ),
                )
            }
        }

    fun readAlgo25(): LegacyRead<ReadRows<Algo25Row>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            db.readRows<Algo25Row>(
                "algo_25",
                "SELECT $COLUMN_ALGO_ADDRESS, $COLUMN_ENCRYPTED_SECRET_KEY FROM algo_25",
            ) { c ->
                val address = c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null
                Algo25Row(
                    address = address,
                    secretKey = decryptor.decrypt(
                        c.optBlob(COLUMN_ENCRYPTED_SECRET_KEY),
                        "algo_25.$COLUMN_ENCRYPTED_SECRET_KEY",
                    ),
                )
            }
        }

    /**
     * The secret-bearing rows, named the way JS names its secrets and read without decrypting them. A row with no
     * ciphertext holds no secret, matching a read that comes back absent. Rows that could not be named are in `skipped`.
     */
    fun readSecretRowRefs(): LegacyRead<ReadRows<LegacySecretRef>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            val reads = listOf(
                db.readRows<LegacySecretRef>(
                    "algo_25",
                    "SELECT $COLUMN_ALGO_ADDRESS FROM algo_25 WHERE $COLUMN_ENCRYPTED_SECRET_KEY IS NOT NULL",
                ) { c ->
                    LegacySecretRef.AccountKey(c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null)
                },
                db.readRows<LegacySecretRef>(
                    "hd_seeds",
                    "SELECT $COLUMN_SEED_ID FROM hd_seeds WHERE $COLUMN_ENCRYPTED_ENTROPY IS NOT NULL",
                ) { c ->
                    LegacySecretRef.HdWallet(c.optInt(COLUMN_SEED_ID)?.toString() ?: return@readRows null)
                },
                db.readRows<LegacySecretRef>(
                    "hd_keys",
                    "SELECT $COLUMN_SEED_ID, $COLUMN_ALGO_ADDRESS FROM hd_keys WHERE $COLUMN_ENCRYPTED_PRIVATE_KEY IS NOT NULL",
                ) { c ->
                    LegacySecretRef.HdAddressKey(
                        walletId = c.optInt(COLUMN_SEED_ID)?.toString() ?: return@readRows null,
                        address = c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null,
                    )
                },
            )
            LegacyRead.Read(
                ReadRows(
                    reads.flatMap { it.valueOrNull()?.rows.orEmpty() }, // allow-swallow: readRows is Read or Absent (a throwing query fails the whole open), and a missing table holds no secret
                    reads.sumOf { it.valueOrNull()?.skipped ?: 0 },
                ),
            )
        }

    fun readNoAuthAddresses(): LegacyRead<ReadRows<String>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            db.readRows<String>("no_auth", "SELECT $COLUMN_ALGO_ADDRESS FROM no_auth") { c ->
                c.optString(COLUMN_ALGO_ADDRESS)
            }
        }

    fun readLedgerBle(): LegacyRead<ReadRows<LedgerBleRow>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            db.readRows<LedgerBleRow>(
                "ledger_ble",
                "SELECT $COLUMN_ALGO_ADDRESS, $COLUMN_DEVICE_MAC_ADDRESS, $COLUMN_ACCOUNT_INDEX_IN_LEDGER, $COLUMN_BLUETOOTH_NAME " +
                    "FROM ledger_ble",
            ) { c ->
                val address = c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null
                // A Ledger row without a BLE address can't reconnect; it is skipped (and counted) so the account routes as unroutable.
                val bluetoothAddress = c.optString(COLUMN_DEVICE_MAC_ADDRESS) ?: return@readRows null
                LedgerBleRow(
                    address = address,
                    bluetoothAddress = bluetoothAddress,
                    bluetoothName = c.optString(COLUMN_BLUETOOTH_NAME),
                    positionInLedger = c.optInt(COLUMN_ACCOUNT_INDEX_IN_LEDGER) ?: 0,
                )
            }
        }

    // Skipped rows from both joint tables are counted together.
    fun readJointAccounts(): LegacyRead<ReadRows<JointAccountRow>> =
        openLegacyDatabaseReadOnly(coordinator, AddressDbMigrations.PLAN) { db ->
            val participantsRead = db.readRows<JointParticipantRow>(
                "joint_participant",
                "SELECT $COLUMN_JOINT_ADDRESS, $COLUMN_PARTICIPANT_INDEX, $COLUMN_PARTICIPANT_ADDRESS FROM joint_participant",
            ) { c ->
                JointParticipantRow(
                    jointAddress = c.optString(COLUMN_JOINT_ADDRESS) ?: return@readRows null,
                    index = c.optInt(COLUMN_PARTICIPANT_INDEX) ?: return@readRows null,
                    address = c.optString(COLUMN_PARTICIPANT_ADDRESS) ?: return@readRows null,
                )
            }
            // A joint account without its participants would import as a broken multisig.
            if (participantsRead is LegacyRead.Failed) return@openLegacyDatabaseReadOnly participantsRead
            val participants = participantsRead.valueOrNull()
            val byAddress = participants?.rows.orEmpty().groupBy { it.jointAddress }

            val jointsRead = db.readRows<JointAccountRow>(
                "joint_account",
                "SELECT $COLUMN_ALGO_ADDRESS, $COLUMN_THRESHOLD, $COLUMN_VERSION FROM joint_account",
            ) { c ->
                val address = c.optString(COLUMN_ALGO_ADDRESS) ?: return@readRows null
                // A missing threshold would surface as a broken multisig, and a non-positive one is invalid.
                val threshold = c.optInt(COLUMN_THRESHOLD)?.takeIf { it > 0 } ?: return@readRows null
                JointAccountRow(
                    address = address,
                    threshold = threshold,
                    version = c.optInt(COLUMN_VERSION) ?: 0,
                    participants = byAddress[address].orEmpty().sortedBy { it.index }.map { it.address },
                )
            }
            when (jointsRead) {
                is LegacyRead.Read -> LegacyRead.Read(
                    ReadRows(jointsRead.value.rows, jointsRead.value.skipped + (participants?.skipped ?: 0)),
                )
                is LegacyRead.Absent -> LegacyRead.Absent
                is LegacyRead.Failed -> jointsRead
            }
        }

    private companion object {
        const val COLUMN_ALGO_ADDRESS = "algo_address"
        const val COLUMN_SEED_ID = "seed_id"
        const val COLUMN_ENCRYPTED_ENTROPY = "encrypted_entropy"
        const val COLUMN_ENCRYPTED_PRIVATE_KEY = "encrypted_private_key"
        const val COLUMN_ENCRYPTED_SECRET_KEY = "encrypted_secret_key"
        const val COLUMN_ACCOUNT = "account"
        const val COLUMN_CHANGE = "change"
        const val COLUMN_KEY_INDEX = "key_index"
        const val COLUMN_DERIVATION_TYPE = "derivation_type"
        const val COLUMN_DEVICE_MAC_ADDRESS = "device_mac_address"
        const val COLUMN_BLUETOOTH_NAME = "bluetooth_name"
        const val COLUMN_ACCOUNT_INDEX_IN_LEDGER = "account_index_in_ledger"
        const val COLUMN_JOINT_ADDRESS = "joint_address"
        const val COLUMN_PARTICIPANT_INDEX = "participant_index"
        const val COLUMN_PARTICIPANT_ADDRESS = "participant_address"
        const val COLUMN_THRESHOLD = "threshold"
        const val COLUMN_VERSION = "version"
    }
}
