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
import LocalAuthentication
import Security
import UIKit

/// DESTRUCTIVE: removes legacy artifacts (Core Data store + WAL/SHM, Pera 6's UserDefaults keys, legacy-service Keychain entries).
/// The two post-migration wipes delete only secrets JS named, each proved by the verified-delete gate or discarded by the user.
final class LegacyDataWiper {

    /// Destructive wipe for Delete all data and the simulator: every artifact, the whole App Group defaults suite included, failures only logged.
    func forceClear() {
        let log = LegacyMigrationConstants.logTag
        NSLog("[%@] clear() begin", log)
        _ = wipeStores(at: AppGroupResolver.shared.storeCandidates())
        wipeUserDefaults()
        wipeMigratedDefaults()
        // The user asked for everything to go, so a Face ID prompt here is expected.
        _ = wipeKeychain(allowsInteraction: true, allowedSecrets: nil)
        AppGroupResolver.shared.invalidateCache()
        NSLog("[%@] clear() complete", log)
    }

    /// Post-migration wipe on a live wallet. The Core Data store goes last because it is what `hasLegacyData` checks, so a
    /// failed or interrupted wipe is still detected and retried. Pera 6's preferences live in standard defaults beside
    /// Pera 7's own, so only Pera 6's keys are removed.
    ///
    /// Any Keychain secret outside `secrets`, or one that cannot be listed to be checked, deletes nothing and throws.
    /// Only the stores in `storeLocations` go: those are the ones JS read the accounts from.
    func wipeMigrated(
        proved: Int,
        secrets: Set<LegacySecretRef>,
        storeLocations: Set<LegacyStoreLocation>
    ) throws {
        guard proved >= 0 else {
            throw LegacyMigrationError.wipe("no gate authorization")
        }
        let keychain = wipeKeychain(allowsInteraction: false, allowedSecrets: secrets)
        guard keychain.failures.isEmpty else {
            throw LegacyMigrationError.wipe(keychain.failures.joined(separator: "; "))
        }
        wipeMigratedDefaults()
        let storeFailures = wipeStores(
            at: AppGroupResolver.shared.locatedStoreCandidates()
                .filter { storeLocations.contains($0.location) }
                .map(\.url)
        )
        AppGroupResolver.shared.invalidateCache()
        guard storeFailures.isEmpty else {
            throw LegacyMigrationError.wipe(storeFailures.joined(separator: "; "))
        }
    }

    /// Deletes exactly `secrets`, and only while no store file exists. Returns whether anything was deleted. Why these
    /// keys go without a store to import from: `MigrationService.wipeOrphanedLegacySecrets`.
    func wipeOrphanedSecrets(proved: Int, secrets: Set<LegacySecretRef>) throws -> Bool {
        guard proved >= 0 else {
            throw LegacyMigrationError.wipe("no gate authorization")
        }
        guard OrphanedSecretsReader.isOrphaned() else {
            return false
        }
        guard let accessGroup = LegacyKeychainAccessGroup.resolve() else {
            throw LegacyMigrationError.wipe("no access group of this build")
        }
        var deleted = 0
        var failures: [String] = []
        // Only the secrets go: an uninstall removes Pera 6's settings with the app, so settings still here were never
        // migrated and are the only copy.
        for ref in secrets {
            guard let service = ref.keychainService, let account = ref.keychainAccount else {
                throw LegacyMigrationError.wipe("unproven secret")
            }
            let status = SecItemDelete([
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecAttrAccessGroup as String: accessGroup,
                kSecUseAuthenticationContext as String: LegacyKeychainListing.silentContext(),
            ] as CFDictionary)
            if status == errSecSuccess {
                deleted += 1
            } else if status != errSecItemNotFound {
                LegacyKeychainListing.logFailure("SecItemDelete", service: service, status: status)
                failures.append("delete \(service) status=\(status)")
            }
        }
        guard failures.isEmpty else {
            throw LegacyMigrationError.wipe(failures.joined(separator: "; "))
        }
        return deleted > 0
    }

    private func wipeStores(at storeURLs: [URL]) -> [String] {
        var failures: [String] = []
        let fm = FileManager.default
        for storeBase in storeURLs {
            // SQLite gotcha: delete WAL/SHM before the main DB or journals can replay into a fresh store. Core Data keeps
            // large attribute values outside the DB in a hidden `.<store>_SUPPORT` folder beside it.
            let supportFolder = storeBase.deletingLastPathComponent()
                .appendingPathComponent(".\(storeBase.deletingPathExtension().lastPathComponent)_SUPPORT")
            let urls = ["-wal", "-shm", ""].map { URL(fileURLWithPath: storeBase.path + $0) } + [supportFolder]
            for url in urls {
                guard fm.fileExists(atPath: url.path) else { continue }
                do {
                    try fm.removeItem(at: url)
                } catch {
                    NSLog(
                        "[%@] failed to delete %@: %@",
                        LegacyMigrationConstants.logTag,
                        url.lastPathComponent,
                        error.localizedDescription
                    )
                    failures.append("delete \(url.lastPathComponent)")
                }
            }
        }
        return failures
    }

    private func wipeUserDefaults() {
        guard let resolved = AppGroupResolver.shared.resolve() else {
            return
        }
        guard let defaults = UserDefaults(suiteName: resolved.appGroupId) else {
            return
        }
        defaults.removePersistentDomain(forName: resolved.appGroupId)
    }

    private func wipeMigratedDefaults() {
        let defaults = UserDefaults.standard
        for key in defaults.dictionaryRepresentation().keys where LegacyMigrationConstants.DefaultsKey.isPera6Key(key) {
            defaults.removeObject(forKey: key)
        }
    }

    private struct KeychainWipeResult {
        var deleted = 0
        var failures: [String] = []
    }

    /// `allowedSecrets` nil deletes everything (Delete all data); a set deletes nothing unless every secret it finds is in it.
    private func wipeKeychain(allowsInteraction: Bool, allowedSecrets: Set<LegacySecretRef>?) -> KeychainWipeResult {
        // Security gate: only wipe Keychain groups whose suffix matches this build's bundle id, or it would nuke other variants' (prod/beta) legacy Keychain items.
        guard let bundleId = Bundle.main.bundleIdentifier else {
            return KeychainWipeResult(failures: ["no bundle identifier"])
        }
        let variantSuffix = "." + bundleId

        let services = [
            LegacyMigrationConstants.KeychainService.tokenPrivate,
            LegacyMigrationConstants.KeychainService.hdwallet,
            LegacyMigrationConstants.KeychainService.biometricStorage,
            LegacyMigrationConstants.KeychainService.storage,
        ]
        var outcome = KeychainWipeResult()
        var listings: [ServiceListing] = []
        var unlistedServices: [String] = []
        for service in services {
            let listed = allowsInteraction ? listInteractively(service) : LegacyKeychainListing.listSilently(service)
            switch listed {
            case .success(let listing): listings.append(listing)
            case .failure(let failure):
                outcome.failures.append(failure.message)
                unlistedServices.append(service)
            }
        }
        // The silent wipes list every service before deleting anything: a locked device fails some lookups, and leaving
        // half of an account's secrets behind is worse than leaving all of them for the next launch. Delete all data never
        // retries, so a cancelled Face ID prompt there must not keep the other services' keys.
        guard allowsInteraction || outcome.failures.isEmpty else { return outcome }
        if let allowedSecrets, let failure = unprovenSecretFailure(in: listings, variantSuffix: variantSuffix, allowed: allowedSecrets) {
            return KeychainWipeResult(failures: [failure])
        }
        // Resolving writes and deletes a probe item, so only when a gated delete will run.
        let needsGatedDelete = !unlistedServices.isEmpty || listings.contains { $0.hasGatedItems }
        let legacyAccessGroup = needsGatedDelete ? LegacyKeychainAccessGroup.resolve() : nil
        for listing in listings {
            let listed = deleteListed(
                listing.items,
                service: listing.service,
                variantSuffix: variantSuffix,
                isSilent: !allowsInteraction
            )
            outcome.deleted += listed.deleted
            outcome.failures += listed.failures
            if listing.hasGatedItems {
                let gated = deleteGated(service: listing.service, accessGroup: legacyAccessGroup)
                outcome.deleted += gated.deleted
                outcome.failures += gated.failures
            }
        }
        // Reached only when prompts are allowed (Delete all data, the simulator reset), after a cancelled or failed
        // prompt: the unlisted service's items still go, through the delete that never prompts.
        for service in unlistedServices {
            let gated = deleteGated(service: service, accessGroup: legacyAccessGroup)
            outcome.deleted += gated.deleted
            outcome.failures += gated.failures
        }
        return outcome
    }

    private func listInteractively(_ service: String) -> Result<ServiceListing, KeychainListFailure> {
        let listed = LegacyKeychainListing.listItems(service: service, options: [:])
        switch listed.status {
        case errSecItemNotFound:
            return .success(ServiceListing(service: service, items: [], hasGatedItems: false))
        case errSecSuccess:
            return .success(ServiceListing(service: service, items: listed.items, hasGatedItems: false))
        default:
            LegacyKeychainListing.logFailure("SecItemCopyMatching", service: service, status: listed.status)
            return .failure(KeychainListFailure(message: "list \(service) status=\(listed.status)", reason: .unknown))
        }
    }

    /// Whether a secret service holds an item JS gave no scope for, or one that cannot be listed to be checked.
    private func unprovenSecretFailure(
        in listings: [ServiceListing],
        variantSuffix: String,
        allowed: Set<LegacySecretRef>
    ) -> String? {
        let secretServices = [
            LegacyMigrationConstants.KeychainService.tokenPrivate,
            LegacyMigrationConstants.KeychainService.hdwallet,
        ]
        for listing in listings where secretServices.contains(listing.service) {
            if listing.hasGatedItems {
                return "unproven secret"
            }
            for item in listing.items {
                guard
                    let account = item[kSecAttrAccount as String] as? String,
                    let accessGroup = item[kSecAttrAccessGroup as String] as? String,
                    accessGroup.hasSuffix(variantSuffix),
                    let ref = LegacySecretRef(keychainService: listing.service, account: account)
                else { continue }
                if case .unknown = ref { return "unproven secret" }
                if !allowed.contains(ref) { return "unproven secret" }
            }
        }
        return nil
    }

    private func deleteListed(
        _ items: [[String: Any]],
        service: String,
        variantSuffix: String,
        isSilent: Bool
    ) -> KeychainWipeResult {
        var outcome = KeychainWipeResult()
        for item in items {
            guard
                let account = item[kSecAttrAccount as String] as? String,
                let accessGroup = item[kSecAttrAccessGroup as String] as? String,
                accessGroup.hasSuffix(variantSuffix)
            else { continue }
            var deleteQuery: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecAttrAccessGroup as String: accessGroup,
            ]
            if isSilent {
                deleteQuery[kSecUseAuthenticationContext as String] = LegacyKeychainListing.silentContext()
            }
            let deleteStatus = SecItemDelete(deleteQuery as CFDictionary)
            if deleteStatus == errSecSuccess {
                outcome.deleted += 1
            } else if deleteStatus != errSecItemNotFound {
                LegacyKeychainListing.logFailure("SecItemDelete", service: service, status: deleteStatus)
                outcome.failures.append("delete \(service) status=\(deleteStatus)")
            }
        }
        return outcome
    }

    /// The items the UI-skipping list left out. Deleting doesn't evaluate an item's access control, so they go
    /// without being listed, scoped to Pera 6's access group of this build so other variants' items stay. One delete
    /// removes them all, so a success counts as one: callers only need to know whether anything went.
    private func deleteGated(service: String, accessGroup: String?) -> KeychainWipeResult {
        guard let accessGroup else {
            NSLog(
                "[%@] no access group of this build to scope %@ deletes to; leaving its gated items",
                LegacyMigrationConstants.logTag,
                service
            )
            return KeychainWipeResult()
        }
        let deleteQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccessGroup as String: accessGroup,
            kSecUseAuthenticationContext as String: LegacyKeychainListing.silentContext(),
        ]
        let status = SecItemDelete(deleteQuery as CFDictionary)
        switch status {
        case errSecSuccess:
            return KeychainWipeResult(deleted: 1)
        case errSecItemNotFound:
            return KeychainWipeResult()
        // Best effort: an item the OS won't delete without the user stays, rather than the wipe retrying it
        // on every launch.
        case errSecInteractionNotAllowed:
            NSLog(
                "[%@] leaving %@ items that need authentication to delete",
                LegacyMigrationConstants.logTag,
                service
            )
            return KeychainWipeResult()
        default:
            LegacyKeychainListing.logFailure("SecItemDelete (gated)", service: service, status: status)
            return KeychainWipeResult(failures: ["delete \(service) status=\(status)"])
        }
    }
}
