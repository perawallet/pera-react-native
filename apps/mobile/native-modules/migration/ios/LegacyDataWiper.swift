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
final class LegacyDataWiper {

    /// Destructive wipe for Delete all data and the simulator: every artifact, the whole App Group defaults suite included, failures only logged.
    func forceClear() {
        let log = LegacyMigrationConstants.logTag
        NSLog("[%@] clear() begin", log)
        _ = wipeStores(at: AppGroupResolver.shared.storeCandidates())
        wipeUserDefaults()
        wipeMigratedDefaults()
        // The user asked for everything to go, so a Face ID prompt here is expected.
        _ = wipeKeychain(allowsInteraction: true)
        AppGroupResolver.shared.invalidateCache()
        NSLog("[%@] clear() complete", log)
    }

    /// Post-migration wipe on a live wallet. The Core Data store goes last because it is what `hasLegacyData` checks, so a
    /// failed or interrupted wipe is still detected and retried. Pera 6's preferences live in standard defaults beside
    /// Pera 7's own, so only Pera 6's keys are removed.
    func wipeMigrated() throws {
        let keychain = wipeKeychain(allowsInteraction: false)
        guard keychain.failures.isEmpty else {
            throw LegacyMigrationError.wipe(keychain.failures.joined(separator: "; "))
        }
        wipeMigratedDefaults()
        let storeFailures = wipeStores(at: AppGroupResolver.shared.storeCandidates())
        AppGroupResolver.shared.invalidateCache()
        guard storeFailures.isEmpty else {
            throw LegacyMigrationError.wipe(storeFailures.joined(separator: "; "))
        }
    }

    /// Returns whether anything was deleted. Why these keys are wiped, not recovered: `MigrationService.wipeOrphanedLegacySecrets`.
    func wipeOrphanedSecrets() throws -> Bool {
        // A missing entitlement or an unreadable store file must never read as "Pera 6 was uninstalled".
        let candidates = AppGroupResolver.shared.storeCandidates()
        guard !candidates.isEmpty, !candidates.contains(where: storeFileExists) else {
            return false
        }
        // Only the secrets go: an uninstall removes Pera 6's settings with the app, so settings still here were never
        // migrated and are the only copy.
        let keychain = wipeKeychain(allowsInteraction: false)
        guard keychain.failures.isEmpty else {
            throw LegacyMigrationError.wipe(keychain.failures.joined(separator: "; "))
        }
        return keychain.deleted > 0
    }

    private func storeFileExists(at storeURL: URL) -> Bool {
        ["-wal", "-shm", ""].contains { suffix in
            FileManager.default.fileExists(atPath: storeURL.path + suffix)
        }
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

    private struct ServiceListing {
        let service: String
        let items: [[String: Any]]
        /// Items behind Face ID were left out of `items` and still need deleting.
        let hasGatedItems: Bool
    }

    private func wipeKeychain(allowsInteraction: Bool) -> KeychainWipeResult {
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
            let listed = allowsInteraction ? listInteractively(service) : listSilently(service)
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
                let gated = deleteGated(service: listing.service, variantSuffix: variantSuffix)
                outcome.deleted += gated.deleted
                outcome.failures += gated.failures
            }
        }
        // Reached only when prompts are allowed (Delete all data, the simulator reset), after a cancelled or failed
        // prompt: the unlisted service's items still go, through the delete that never prompts.
        for service in unlistedServices {
            let gated = deleteGated(service: service, variantSuffix: variantSuffix)
            outcome.deleted += gated.deleted
            outcome.failures += gated.failures
        }
        return outcome
    }

    private struct KeychainListFailure: Error {
        let message: String
    }

    private func listInteractively(_ service: String) -> Result<ServiceListing, KeychainListFailure> {
        let listed = listItems(service: service, options: [:])
        switch listed.status {
        case errSecItemNotFound:
            return .success(ServiceListing(service: service, items: [], hasGatedItems: false))
        case errSecSuccess:
            return .success(ServiceListing(service: service, items: listed.items, hasGatedItems: false))
        default:
            logFailure("SecItemCopyMatching", service: service, status: listed.status)
            return .failure(KeychainListFailure(message: "list \(service) status=\(listed.status)"))
        }
    }

    /// For the wipes that run unprompted: it never raises UI.
    private func listSilently(_ service: String) -> Result<ServiceListing, KeychainListFailure> {
        // Pera 6 sealed some items behind Face ID. Listing them with UI allowed raises the system prompt at
        // launch and holds the queue every Expo module shares until the user answers it.
        let listed = listItems(service: service, options: [
            kSecUseAuthenticationContext as String: silentContext(),
        ])
        switch listed.status {
        case errSecItemNotFound:
            return .success(ServiceListing(service: service, items: [], hasGatedItems: false))
        case errSecSuccess:
            return .success(ServiceListing(service: service, items: listed.items, hasGatedItems: false))
        case errSecInteractionNotAllowed:
            break
        default:
            logFailure("SecItemCopyMatching", service: service, status: listed.status)
            return .failure(KeychainListFailure(message: "list \(service) status=\(listed.status)"))
        }

        // The same status comes back while the device is locked, and then nothing was read: fail so the wipe
        // runs again rather than deleting the store marker with the keys still in the Keychain.
        guard isProtectedDataAvailable() else {
            return .failure(KeychainListFailure(message: "list \(service) device locked"))
        }

        // One gated item fails a whole kSecMatchLimitAll query; skipping UI returns everything else. Deprecated
        // in favour of LAContext.interactionNotAllowed, which fails the query instead of skipping.
        let ungated = listItems(service: service, options: [
            kSecUseAuthenticationUI as String: kSecUseAuthenticationUISkip,
        ])
        switch ungated.status {
        case errSecSuccess:
            return .success(ServiceListing(service: service, items: ungated.items, hasGatedItems: true))
        case errSecItemNotFound:
            return .success(ServiceListing(service: service, items: [], hasGatedItems: true))
        default:
            logFailure("SecItemCopyMatching (skipping UI)", service: service, status: ungated.status)
            return .failure(KeychainListFailure(message: "list \(service) status=\(ungated.status)"))
        }
    }

    private func listItems(
        service: String,
        options: [String: Any]
    ) -> (status: OSStatus, items: [[String: Any]]) {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecMatchLimit as String: kSecMatchLimitAll,
            kSecReturnAttributes as String: true,
        ]
        query.merge(options) { _, new in new }
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess && !(result is [[String: Any]]) {
            return (errSecDecode, [])
        }
        return (status, result as? [[String: Any]] ?? [])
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
                deleteQuery[kSecUseAuthenticationContext as String] = silentContext()
            }
            let deleteStatus = SecItemDelete(deleteQuery as CFDictionary)
            if deleteStatus == errSecSuccess {
                outcome.deleted += 1
            } else if deleteStatus != errSecItemNotFound {
                logFailure("SecItemDelete", service: service, status: deleteStatus)
                outcome.failures.append("delete \(service) status=\(deleteStatus)")
            }
        }
        return outcome
    }

    /// The items the UI-skipping list left out. Deleting doesn't evaluate an item's access control, so they go
    /// without being listed, scoped to this build's own access group so other variants' items stay. One delete
    /// removes them all, so a success counts as one: callers only need to know whether anything went.
    private func deleteGated(service: String, variantSuffix: String) -> KeychainWipeResult {
        guard let accessGroup = ownAccessGroup(), accessGroup.hasSuffix(variantSuffix) else {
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
            kSecUseAuthenticationContext as String: silentContext(),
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
            logFailure("SecItemDelete (gated)", service: service, status: status)
            return KeychainWipeResult(failures: ["delete \(service) status=\(status)"])
        }
    }

    /// The app's default Keychain access group, read back from a throwaway item: iOS exposes no direct API.
    private func ownAccessGroup() -> String? {
        let probe: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "pera.migration.access-group-probe",
            kSecAttrAccount as String: "probe",
        ]
        SecItemDelete(probe as CFDictionary)
        defer { SecItemDelete(probe as CFDictionary) }
        var added = probe
        added[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        added[kSecReturnAttributes as String] = true
        var result: AnyObject?
        guard
            SecItemAdd(added as CFDictionary, &result) == errSecSuccess,
            let attributes = result as? [String: Any]
        else { return nil }
        return attributes[kSecAttrAccessGroup as String] as? String
    }

    private func silentContext() -> LAContext {
        let context = LAContext()
        context.interactionNotAllowed = true
        return context
    }

    /// UIKit state, so it is read on the main thread; this runs on the Expo module queue.
    private func isProtectedDataAvailable() -> Bool {
        if Thread.isMainThread {
            return UIApplication.shared.isProtectedDataAvailable
        }
        return DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
    }

    private func logFailure(_ call: String, service: String, status: OSStatus) {
        NSLog("[%@] %@ failed: service=%@ status=%d", LegacyMigrationConstants.logTag, call, service, status)
    }
}
