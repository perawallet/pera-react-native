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

/// DESTRUCTIVE: removes legacy artifacts (Core Data store + WAL/SHM, App Group UserDefaults, legacy-service Keychain entries).
final class LegacyDataWiper {

    /// Destructive wipe for Delete all data and the simulator: every artifact, the whole App Group defaults suite included, failures only logged.
    func forceClear() {
        let log = LegacyMigrationConstants.logTag
        NSLog("[%@] clear() begin", log)
        _ = wipeAppGroupContainer()
        wipeUserDefaults()
        // The user asked for everything to go, so a Face ID prompt here is expected.
        _ = wipeKeychain(allowsInteraction: true)
        AppGroupResolver.shared.invalidateCache()
        NSLog("[%@] clear() complete", log)
    }

    /// Post-migration wipe on a live wallet. The Core Data store goes last because it is what `hasLegacyData` checks, so a
    /// failed or interrupted wipe is still detected and retried. The App Group suite also holds the passkey AutoFill
    /// extension's records, so only Pera 6's own defaults keys are removed from it.
    func wipeMigrated() throws {
        let keychainFailures = wipeKeychain(allowsInteraction: false)
        guard keychainFailures.isEmpty else {
            throw LegacyMigrationError.wipe(keychainFailures.joined(separator: "; "))
        }
        wipeMigratedDefaults()
        let storeFailures = wipeAppGroupContainer()
        AppGroupResolver.shared.invalidateCache()
        guard storeFailures.isEmpty else {
            throw LegacyMigrationError.wipe(storeFailures.joined(separator: "; "))
        }
    }

    private func wipeAppGroupContainer() -> [String] {
        guard let resolved = AppGroupResolver.shared.resolve() else {
            return []
        }
        var failures: [String] = []
        let fm = FileManager.default
        let storeBase = resolved.containerURL.appendingPathComponent(
            LegacyMigrationConstants.coreDataStoreFilename
        )
        // SQLite gotcha: delete WAL/SHM before the main DB or journals can replay into a fresh store.
        for suffix in ["-wal", "-shm", ""] {
            let url = URL(fileURLWithPath: storeBase.path + suffix)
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
        guard let resolved = AppGroupResolver.shared.resolve() else {
            return
        }
        guard let defaults = UserDefaults(suiteName: resolved.appGroupId) else {
            return
        }
        for key in LegacyMigrationConstants.DefaultsKey.all {
            defaults.removeObject(forKey: key)
        }
    }

    private func wipeKeychain(allowsInteraction: Bool) -> [String] {
        // Security gate: only wipe Keychain groups whose suffix matches this build's bundle id, or it would nuke other variants' (prod/beta) legacy Keychain items.
        guard let bundleId = Bundle.main.bundleIdentifier else {
            return ["no bundle identifier"]
        }
        let variantSuffix = "." + bundleId

        let services = [
            LegacyMigrationConstants.KeychainService.tokenPrivate,
            LegacyMigrationConstants.KeychainService.hdwallet,
            LegacyMigrationConstants.KeychainService.biometricStorage,
        ]
        return services.flatMap {
            allowsInteraction
                ? wipeKeychainServiceInteractively($0, variantSuffix: variantSuffix)
                : wipeKeychainService($0, variantSuffix: variantSuffix)
        }
    }

    private func wipeKeychainServiceInteractively(_ service: String, variantSuffix: String) -> [String] {
        let listed = listItems(service: service, options: [:])
        switch listed.status {
        case errSecItemNotFound:
            return []
        case errSecSuccess:
            return deleteListed(listed.items, service: service, variantSuffix: variantSuffix, isSilent: false)
        default:
            logFailure("SecItemCopyMatching", service: service, status: listed.status)
            return ["list \(service) status=\(listed.status)"]
        }
    }

    /// For the post-migration wipe, which runs unprompted: it never raises UI.
    private func wipeKeychainService(_ service: String, variantSuffix: String) -> [String] {
        // Pera 6 sealed some items behind Face ID. Listing them with UI allowed raises the system prompt at
        // launch and holds the queue every Expo module shares until the user answers it.
        let listed = listItems(service: service, options: [
            kSecUseAuthenticationContext as String: silentContext(),
        ])
        switch listed.status {
        case errSecItemNotFound:
            return []
        case errSecSuccess:
            return deleteListed(listed.items, service: service, variantSuffix: variantSuffix, isSilent: true)
        case errSecInteractionNotAllowed:
            break
        default:
            logFailure("SecItemCopyMatching", service: service, status: listed.status)
            return ["list \(service) status=\(listed.status)"]
        }

        // The same status comes back while the device is locked, and then nothing was read: fail so the wipe
        // runs again rather than deleting the store marker with the keys still in the Keychain.
        guard isProtectedDataAvailable() else {
            return ["list \(service) device locked"]
        }

        // One gated item fails a whole kSecMatchLimitAll query; skipping UI returns everything else. Deprecated
        // in favour of LAContext.interactionNotAllowed, which fails the query instead of skipping.
        let ungated = listItems(service: service, options: [
            kSecUseAuthenticationUI as String: kSecUseAuthenticationUISkip,
        ])
        var failures: [String] = []
        switch ungated.status {
        case errSecSuccess:
            failures += deleteListed(ungated.items, service: service, variantSuffix: variantSuffix, isSilent: true)
        case errSecItemNotFound:
            break
        default:
            logFailure("SecItemCopyMatching (skipping UI)", service: service, status: ungated.status)
            failures.append("list \(service) status=\(ungated.status)")
        }
        return failures + deleteGated(service: service, variantSuffix: variantSuffix)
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
    ) -> [String] {
        var failures: [String] = []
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
            if deleteStatus != errSecSuccess && deleteStatus != errSecItemNotFound {
                logFailure("SecItemDelete", service: service, status: deleteStatus)
                failures.append("delete \(service) status=\(deleteStatus)")
            }
        }
        return failures
    }

    /// The items the UI-skipping list left out. Deleting doesn't evaluate an item's access control, so they go
    /// without being listed, scoped to this build's own access group so other variants' items stay.
    private func deleteGated(service: String, variantSuffix: String) -> [String] {
        guard let accessGroup = ownAccessGroup(), accessGroup.hasSuffix(variantSuffix) else {
            NSLog(
                "[%@] no access group of this build to scope %@ deletes to; leaving its gated items",
                LegacyMigrationConstants.logTag,
                service
            )
            return []
        }
        let deleteQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccessGroup as String: accessGroup,
            kSecUseAuthenticationContext as String: silentContext(),
        ]
        let status = SecItemDelete(deleteQuery as CFDictionary)
        switch status {
        case errSecSuccess, errSecItemNotFound:
            return []
        // Best effort: an item the OS won't delete without the user stays, rather than the wipe retrying it
        // on every launch.
        case errSecInteractionNotAllowed:
            NSLog(
                "[%@] leaving %@ items that need authentication to delete",
                LegacyMigrationConstants.logTag,
                service
            )
            return []
        default:
            logFailure("SecItemDelete (gated)", service: service, status: status)
            return ["delete \(service) status=\(status)"]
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
