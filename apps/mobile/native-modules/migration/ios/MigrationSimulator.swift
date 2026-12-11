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

import Foundation

/// DEV-ONLY orchestrator for the iOS Migration Simulator: materializes a full legacy on-device state (Core Data + Keychain + UserDefaults).
enum MigrationSimulator {

    static func generate(
        dbName: String,
        version: Int,
        includeUnroutable: Bool,
        includeAuthState: Bool,
        storeInAppSandbox: Bool,
        keyFault: KeychainFixture.KeyFault,
        includeEmptyStoreBeside: Bool
    ) throws {
        // Deletes the real legacy store and plants accounts whose keys derive
        // from a public constant (FixtureCrypto) — never in the store app.
        guard Bundle.main.bundleIdentifier != LegacyMigrationConstants.productionBundleId else {
            throw LegacyMigrationError.simulator(
                "refused: the migration simulator is disabled in the production app"
            )
        }

        guard dbName == LegacyMigrationConstants.simulatorStoreName else {
            throw LegacyMigrationError.simulator(
                "unknown dbName '\(dbName)' (expected '\(LegacyMigrationConstants.simulatorStoreName)')"
            )
        }

        guard let container = AppGroupResolver.shared.writableContainer() else {
            throw LegacyMigrationError.simulator(
                "App Group container could not be resolved. Build with "
                    + "PERA_BUNDLE_IDS=legacy so the legacy App Group + Keychain "
                    + "entitlements are present."
            )
        }

        AppGroupResolver.shared.storeCandidates().forEach(deleteStoreFiles)
        let storeURL = storeInAppSandbox
            ? AppGroupResolver.shared.sandboxStoreURL()
            : container.coreDataStoreURL
        guard let storeURL else {
            throw LegacyMigrationError.simulator("app sandbox Application Support could not be resolved")
        }
        let emptyStoreURL = storeInAppSandbox
            ? container.coreDataStoreURL
            : AppGroupResolver.shared.sandboxStoreURL()
        if includeEmptyStoreBeside && emptyStoreURL == nil {
            throw LegacyMigrationError.simulator("app sandbox Application Support could not be resolved")
        }

        do {
            try FileManager.default.createDirectory(
                at: storeURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try CoreDataStoreFixture.write(
                to: storeURL,
                includeUnroutable: includeUnroutable
            )
            if includeEmptyStoreBeside, let emptyStoreURL {
                try FileManager.default.createDirectory(
                    at: emptyStoreURL.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
                try CoreDataStoreFixture.writeEmpty(to: emptyStoreURL)
            }
            try KeychainFixture.generate(includeAuthState: includeAuthState, keyFault: keyFault)
            UserDefaultsFixture.generate(includeAuthState: includeAuthState)
        } catch {
            AppGroupResolver.shared.storeCandidates().forEach(deleteStoreFiles)
            throw error
        }

        AppGroupResolver.shared.invalidateCache()
    }

    /// Pera 6's Keychain items with no store, as left behind when Pera 6 is uninstalled before Pera 7 is installed.
    static func generateOrphanedSecrets() throws {
        guard Bundle.main.bundleIdentifier != LegacyMigrationConstants.productionBundleId else {
            throw LegacyMigrationError.simulator(
                "refused: the migration simulator is disabled in the production app"
            )
        }
        guard AppGroupResolver.shared.writableContainer() != nil else {
            throw LegacyMigrationError.simulator(
                "App Group container could not be resolved. Build with "
                    + "PERA_BUNDLE_IDS=legacy so the legacy App Group + Keychain "
                    + "entitlements are present."
            )
        }
        AppGroupResolver.shared.storeCandidates().forEach(deleteStoreFiles)
        try KeychainFixture.generate(includeAuthState: true)
        try KeychainFixture.generateBiometryGatedItem()
        AppGroupResolver.shared.invalidateCache()
    }

    private static func deleteStoreFiles(at storeURL: URL) {
        let fileManager = FileManager.default
        for suffix in ["-wal", "-shm", "-journal", ""] {
            let url = URL(fileURLWithPath: storeURL.path + suffix)
            if fileManager.fileExists(atPath: url.path) {
                try? fileManager.removeItem(at: url)
            }
        }
    }
}
