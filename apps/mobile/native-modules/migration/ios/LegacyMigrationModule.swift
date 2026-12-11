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

import ExpoModulesCore

struct SimulateLegacyDatabaseArgs: Record {
  @Field var dbName: String = ""
  @Field var version: Int = LegacyMigrationConstants.simulatorVersion
  @Field var includeUnroutableAccounts: Bool = false
  @Field var includeAuthState: Bool = false
  @Field var storeInAppSandbox: Bool = false
  @Field var keyFault: String = "none"
  @Field var includeEmptyStoreBeside: Bool = false
}

public class LegacyMigrationModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LegacyMigration")

    AsyncFunction("hasLegacyData") { () -> Bool in
      AppGroupResolver.shared.hasLegacyData()
    }

    AsyncFunction("getLegacyData") { () -> Any in
      LegacyDataBuilder().build()
    }

    AsyncFunction("getMigrationPlans") { () -> [[String: Any]] in
      [[
        "dbName": LegacyMigrationConstants.simulatorStoreName,
        "targetVersion": LegacyMigrationConstants.simulatorVersion,
        "oldestSupported": LegacyMigrationConstants.simulatorVersion,
        "readerImpact":
          "iOS legacy store: Core Data (User blob, contacts, passkeys) + "
          + "Keychain (algo25 / HD keys, PIN, biometric) + standard "
          + "UserDefaults (preferences). No schema versioning — tolerant "
          + "decode handles every legacy version. Generate writes the full "
          + "fixture set in one call.",
        "migrations": [Any](),
      ]]
    }

    AsyncFunction("simulateLegacyDatabase") { (args: SimulateLegacyDatabaseArgs) throws in
      guard let keyFault = KeychainFixture.KeyFault(rawValue: args.keyFault) else {
        throw LegacyMigrationError.simulator("unknown keyFault '\(args.keyFault)'")
      }
      try MigrationSimulator.generate(
        dbName: args.dbName,
        version: args.version,
        includeUnroutable: args.includeUnroutableAccounts,
        includeAuthState: args.includeAuthState,
        storeInAppSandbox: args.storeInAppSandbox,
        keyFault: keyFault,
        includeEmptyStoreBeside: args.includeEmptyStoreBeside
      )
    }

    AsyncFunction("resetLegacyData") { () in
      LegacyDataWiper().forceClear()
    }

    AsyncFunction("wipeMigratedLegacyData") {
      (proved: Int, secrets: [LegacySecretRefArg], storeLocations: [String]) throws in
      let locations = try storeLocations.map { raw -> LegacyStoreLocation in
        guard let location = LegacyStoreLocation(rawValue: raw) else {
          throw LegacyMigrationError.wipe("unknown store location")
        }
        return location
      }
      try LegacyDataWiper().wipeMigrated(
        proved: proved,
        secrets: Set(try secrets.map { try $0.toRef() }),
        storeLocations: Set(locations)
      )
    }

    AsyncFunction("wipeOrphanedLegacySecrets") {
      (proved: Int, secrets: [LegacySecretRefArg]) throws -> Bool in
      try LegacyDataWiper().wipeOrphanedSecrets(
        proved: proved,
        secrets: Set(try secrets.map { try $0.toRef() })
      )
    }

    AsyncFunction("getOrphanedLegacySecrets") { () -> [String: Any] in
      OrphanedSecretsReader().read()
    }

    AsyncFunction("simulateOrphanedLegacySecrets") { () throws in
      try MigrationSimulator.generateOrphanedSecrets()
    }
  }
}
