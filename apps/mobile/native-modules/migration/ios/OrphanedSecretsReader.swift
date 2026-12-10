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

/// Reads the Pera 6 secrets still in the Keychain once the store that listed them is gone, so JS can prove each one was
/// imported before anything is deleted.
final class OrphanedSecretsReader {

    /// Store candidates exist and no store file does. A missing entitlement or an unreadable store file must never read
    /// as "Pera 6 was uninstalled".
    static func isOrphaned() -> Bool {
        let candidates = AppGroupResolver.shared.storeCandidates()
        return !candidates.isEmpty && !candidates.contains(where: storeFileExists)
    }

    private static func storeFileExists(at storeURL: URL) -> Bool {
        ["-wal", "-shm", ""].contains { suffix in
            FileManager.default.fileExists(atPath: storeURL.path + suffix)
        }
    }

    private struct WalletEntry {
        var entropy: LegacyRead<Data> = .absent
        var keys: [(address: String, privateKey: LegacyRead<Data>)] = []
    }

    /// A wire read map: `absent` while a store exists or nothing is left, `failed` when the Keychain cannot be listed.
    func read() -> [String: Any] {
        guard Self.isOrphaned(), let variantSuffix = LegacyKeychainListing.variantSuffix() else {
            return BridgeRead.absent()
        }

        var refs: [LegacySecretRef] = []
        for service in [
            LegacyMigrationConstants.KeychainService.tokenPrivate,
            LegacyMigrationConstants.KeychainService.hdwallet,
        ] {
            switch LegacyKeychainListing.listSilently(service) {
            case .failure(let failure):
                return BridgeRead.failed(failure.reason)
            case .success(let listing):
                // Items behind Face ID are not listed and cannot be proven, so none of them is deleted.
                if listing.hasGatedItems {
                    return BridgeRead.failed(.locked)
                }
                for item in listing.items {
                    guard
                        let account = item[kSecAttrAccount as String] as? String,
                        let accessGroup = item[kSecAttrAccessGroup as String] as? String,
                        accessGroup.hasSuffix(variantSuffix),
                        let ref = LegacySecretRef(keychainService: service, account: account)
                    else { continue }
                    refs.append(ref)
                }
            }
        }

        let keychain = KeychainReader()
        var accountKeys: [[String: Any]] = []
        var wallets: [String: WalletEntry] = [:]
        for ref in refs {
            switch ref {
            case .accountKey(let address):
                var key = BridgeMap()
                key.putString("address", address)
                key.putRead("secretKey", keychain.readAccountSecretKey(for: address)) {
                    $0.base64EncodedString()
                }
                accountKeys.append(key.dict)
            case .hdWallet(let walletId):
                wallets[walletId, default: WalletEntry()].entropy =
                    HdWalletsBuilder.readWalletEntropy(walletId: walletId, keychain: keychain)
            case .hdAddressKey(let walletId, let address):
                let privateKey = HdWalletsBuilder.readHDPrivateKey(
                    walletId: walletId,
                    address: address,
                    keychain: keychain
                )
                wallets[walletId, default: WalletEntry()].keys.append((address, privateKey))
            case .unknown:
                continue
            }
        }

        let hdWallets: [[String: Any]] = wallets.map { walletId, entry in
            var wallet = BridgeMap()
            wallet.putString("walletId", walletId)
            wallet.putRead("entropy", entry.entropy) { $0.base64EncodedString() }
            wallet.putRaw("keys", entry.keys.map { key -> [String: Any] in
                var map = BridgeMap()
                map.putString("address", key.address)
                map.putRead("privateKey", key.privateKey) { $0.base64EncodedString() }
                return map.dict
            })
            return wallet.dict
        }

        guard !accountKeys.isEmpty || !hdWallets.isEmpty else {
            return BridgeRead.absent()
        }
        return BridgeRead.read(["accountKeys": accountKeys, "hdWallets": hdWallets])
    }
}
