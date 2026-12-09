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
import Security

/// The Keychain access group Pera 6 wrote its secrets to: `<team id>.<bundle id>`, the application-identifier group.
/// Not this app's default group, which is the first `keychain-access-groups` entry (the passkey extension's shared
/// group), so an item added or deleted without an explicit group misses Pera 6's.
enum LegacyKeychainAccessGroup {

    static func resolve() -> String? {
        guard
            let bundleId = Bundle.main.bundleIdentifier,
            let defaultGroup = defaultAccessGroup(),
            let dot = defaultGroup.firstIndex(of: ".")
        else { return nil }
        return defaultGroup[..<dot] + "." + bundleId
    }

    /// Read back from a throwaway item: iOS exposes no direct API. Every group the app holds starts with the team id.
    private static func defaultAccessGroup() -> String? {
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
}
