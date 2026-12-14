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
import Foundation

/// One Pera 6 Keychain secret, named the way `LegacySecretRef` is in `extensions/platform`.
enum LegacySecretRef: Hashable {
    case accountKey(address: String)
    case hdWallet(walletId: String)
    case hdAddressKey(walletId: String, address: String)
    /// An item in a secret service that no known account pattern covers.
    case unknown(account: String)

    /// Nil for an item that holds no secret (the PIN and the biometric flag).
    init?(keychainService: String, account: String) {
        let accounts = LegacyMigrationConstants.KeychainAccount.self
        switch keychainService {
        case LegacyMigrationConstants.KeychainService.tokenPrivate:
            if account == accounts.pinCode || account == accounts.biometricFlag {
                return nil
            }
            if account.hasPrefix(accounts.privateKeyPrefix) {
                self = .accountKey(address: String(account.dropFirst(accounts.privateKeyPrefix.count)))
            } else {
                self = .unknown(account: account)
            }
        case LegacyMigrationConstants.KeychainService.hdwallet:
            if account.hasPrefix(accounts.hdWalletPrefix) {
                self = .hdWallet(walletId: String(account.dropFirst(accounts.hdWalletPrefix.count)))
            } else if account.hasPrefix(accounts.hdAddressPrefix) {
                let rest = account.dropFirst(accounts.hdAddressPrefix.count)
                // The address has no dot, so the last one separates it from the wallet id.
                guard let dot = rest.lastIndex(of: ".") else {
                    self = .unknown(account: account)
                    return
                }
                self = .hdAddressKey(
                    walletId: String(rest[..<dot]),
                    address: String(rest[rest.index(after: dot)...])
                )
            } else {
                self = .unknown(account: account)
            }
        default:
            return nil
        }
    }

    var keychainService: String? {
        switch self {
        case .accountKey: return LegacyMigrationConstants.KeychainService.tokenPrivate
        case .hdWallet, .hdAddressKey: return LegacyMigrationConstants.KeychainService.hdwallet
        case .unknown: return nil
        }
    }

    var keychainAccount: String? {
        let accounts = LegacyMigrationConstants.KeychainAccount.self
        switch self {
        case .accountKey(let address): return accounts.privateKeyPrefix + address
        case .hdWallet(let walletId): return accounts.hdWalletPrefix + walletId
        case .hdAddressKey(let walletId, let address): return accounts.hdAddressPrefix + walletId + "." + address
        case .unknown: return nil
        }
    }
}

/// The bridge shape of a `LegacySecretRef`; `kind` is `account-key`, `hd-wallet` or `hd-address-key`.
struct LegacySecretRefArg: Record {
    @Field var kind: String = ""
    @Field var address: String?
    @Field var walletId: String?

    func toRef() throws -> LegacySecretRef {
        switch (kind, address, walletId) {
        case ("account-key", let address?, _):
            return .accountKey(address: address)
        case ("hd-wallet", _, let walletId?):
            return .hdWallet(walletId: walletId)
        case ("hd-address-key", let address?, let walletId?):
            return .hdAddressKey(walletId: walletId, address: address)
        default:
            throw LegacyMigrationError.wipe("malformed secret ref")
        }
    }
}
