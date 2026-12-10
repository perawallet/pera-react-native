/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */
package com.algorand.perarn.migration.bridge

import com.algorand.perarn.migration.accounts.LegacySecretRef
import com.algorand.perarn.migration.builder.LegacyDataBuilder
import com.algorand.perarn.migration.builder.composeMigrationPlanSummaries
import com.algorand.perarn.migration.fixtures.KeystoreFault
import com.algorand.perarn.migration.fixtures.MigrationSimulator
import com.algorand.perarn.migration.fixtures.PreSixxBlobFault
import com.algorand.perarn.migration.tools.LegacyDataInspector
import com.algorand.perarn.migration.tools.LegacyDataWiper
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class SimulateLegacyDatabaseArgs : Record {
  @Field var dbName: String = ""
  @Field var version: Int = 0
  @Field var includeUnroutableAccounts: Boolean = false
  @Field var includeAuthState: Boolean = false
  @Field var keystoreFault: String = "none"
  @Field var corruptAccountsDatabase: Boolean = false
}

class SimulatePreSixxAccountsArgs : Record {
  @Field var blobFault: String = "none"
}

/** The bridge shape of a `LegacySecretRef`; `kind` is `account-key`, `hd-wallet` or `hd-address-key`. */
class LegacySecretRefArg : Record {
  @Field var kind: String = ""
  @Field var address: String? = null
  @Field var walletId: String? = null

  internal fun toRef(): LegacySecretRef {
    val address = address
    val walletId = walletId
    return when {
      kind == "account-key" && address != null -> LegacySecretRef.AccountKey(address)
      kind == "hd-wallet" && walletId != null -> LegacySecretRef.HdWallet(walletId)
      kind == "hd-address-key" && address != null && walletId != null ->
        LegacySecretRef.HdAddressKey(walletId, address)
      else -> throw IllegalArgumentException("[Migration:wipe] malformed secret ref")
    }
  }
}

class LegacyMigrationModule : Module() {
  private val context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("LegacyMigration")

    AsyncFunction("hasLegacyData") {
      LegacyDataInspector(context).hasLegacyData()
    }

    AsyncFunction("getLegacyData") {
      LegacyDataBuilder(context).build().toHashMap()
    }

    AsyncFunction("getMigrationPlans") {
      composeMigrationPlanSummaries().toArrayList()
    }

    AsyncFunction("simulateLegacyDatabase") { args: SimulateLegacyDatabaseArgs ->
      require(args.dbName.isNotEmpty()) { "dbName is required" }
      MigrationSimulator.generate(
        context,
        args.dbName,
        args.version,
        args.includeUnroutableAccounts,
        args.includeAuthState,
        KeystoreFault.fromWire(args.keystoreFault),
        args.corruptAccountsDatabase,
      )
    }

    AsyncFunction("simulatePreSixxAccounts") { args: SimulatePreSixxAccountsArgs ->
      MigrationSimulator.generatePreSixxAccounts(context, PreSixxBlobFault.fromWire(args.blobFault))
    }

    AsyncFunction("resetLegacyData") {
      LegacyDataWiper(context).forceClear()
    }

    AsyncFunction("wipeMigratedLegacyData") { proved: Int, secrets: List<LegacySecretRefArg>, _: List<String> ->
      LegacyDataWiper(context).wipeMigrated(proved, secrets.map { it.toRef() }.toSet())
    }
  }
}
