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

struct ServiceListing {
    let service: String
    let items: [[String: Any]]
    /// Items behind Face ID were left out of `items` and still need deleting.
    let hasGatedItems: Bool
}

struct KeychainListFailure: Error {
    let message: String
    let reason: BridgeReadFailure
}

/// How the wipes and the orphan read list Pera 6's Keychain items without ever raising UI.
enum LegacyKeychainListing {

    static func listItems(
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

    /// For the callers that run unprompted: it never raises UI.
    static func listSilently(_ service: String) -> Result<ServiceListing, KeychainListFailure> {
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
            return .failure(KeychainListFailure(message: "list \(service) status=\(listed.status)", reason: .unknown))
        }

        // The same status comes back while the device is locked, and then nothing was read: fail so the wipe
        // runs again rather than deleting the store marker with the keys still in the Keychain.
        guard isProtectedDataAvailable() else {
            return .failure(KeychainListFailure(message: "list \(service) device locked", reason: .locked))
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
            return .failure(KeychainListFailure(message: "list \(service) status=\(ungated.status)", reason: .unknown))
        }
    }

    /// Only items whose access group ends in this build's bundle id are Pera 6's of this build; others belong to the
    /// prod, beta or staging variants.
    static func variantSuffix() -> String? {
        Bundle.main.bundleIdentifier.map { "." + $0 }
    }

    static func silentContext() -> LAContext {
        let context = LAContext()
        context.interactionNotAllowed = true
        return context
    }

    static func logFailure(_ call: String, service: String, status: OSStatus) {
        NSLog("[%@] %@ failed: service=%@ status=%d", LegacyMigrationConstants.logTag, call, service, status)
    }

    /// UIKit state, so it is read on the main thread; this runs on the Expo module queue.
    private static func isProtectedDataAvailable() -> Bool {
        if Thread.isMainThread {
            return UIApplication.shared.isProtectedDataAvailable
        }
        return DispatchQueue.main.sync { UIApplication.shared.isProtectedDataAvailable }
    }
}
