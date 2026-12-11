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

final class KeychainReader {

    private let context: LAContext

    init(context: LAContext = KeychainReader.nonInteractiveContext()) {
        self.context = context
    }

    /// Items behind biometrics or a passcode fail with `errSecInteractionNotAllowed` instead of showing a prompt.
    static func nonInteractiveContext() -> LAContext {
        let context = LAContext()
        context.interactionNotAllowed = true
        return context
    }

    func readPin() -> LegacyRead<Data> {
        readGeneric(
            service: LegacyMigrationConstants.KeychainService.tokenPrivate,
            account: LegacyMigrationConstants.KeychainAccount.pinCode
        )
    }

    /// The flag is an item whose presence is the answer.
    func readBiometricEnabled() -> LegacyRead<Bool> {
        readGeneric(
            service: LegacyMigrationConstants.KeychainService.tokenPrivate,
            account: LegacyMigrationConstants.KeychainAccount.biometricFlag
        ).map { _ in true }
    }

    func readAccountSecretKey(for address: String) -> LegacyRead<Data> {
        let account = LegacyMigrationConstants.KeychainAccount.privateKeyPrefix + address
        return readGeneric(
            service: LegacyMigrationConstants.KeychainService.tokenPrivate,
            account: account
        ).flatMap { data -> LegacyRead<Data> in
            data.count == 64 ? .read(data) : .failed(.corrupt)
        }
    }

    struct HDWalletSeedJSON: Decodable {
        let id: String
        let entropy: String
    }

    struct HDWalletAddressJSON: Decodable {
        let walletId: String
        let address: String
        let publicKey: String?
        let privateKey: String?
    }

    func readHDWalletSeed(walletId: String) -> LegacyRead<HDWalletSeedJSON> {
        let account = LegacyMigrationConstants.KeychainAccount.hdWalletPrefix + walletId
        return readGeneric(
            service: LegacyMigrationConstants.KeychainService.hdwallet,
            account: account
        ).flatMap { decodeJSON($0, as: HDWalletSeedJSON.self) }
    }

    func readHDAddress(walletId: String, address: String) -> LegacyRead<HDWalletAddressJSON> {
        let account = LegacyMigrationConstants.KeychainAccount.hdAddressPrefix
            + walletId + "." + address
        return readGeneric(
            service: LegacyMigrationConstants.KeychainService.hdwallet,
            account: account
        ).flatMap { decodeJSON($0, as: HDWalletAddressJSON.self) }
    }

    static func failure(for status: OSStatus) -> BridgeReadFailure {
        switch status {
        case errSecInteractionNotAllowed, errSecAuthFailed, errSecUserCanceled:
            return .locked
        case errSecMissingEntitlement, errSecNoAccessForItem:
            return .unavailable
        default:
            return .unknown
        }
    }

    private func readGeneric(service: String, account: String) -> LegacyRead<Data> {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseAuthenticationContext as String: context,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return .absent
        }
        guard status == errSecSuccess else {
            LegacyReadLog.failed("keychain \(service)", code: Int(status))
            return .failed(Self.failure(for: status))
        }
        guard let data = result as? Data else {
            LegacyReadLog.failed("keychain \(service) result type", code: Int(status))
            return .failed(.corrupt)
        }
        return .read(data)
    }
}

private func decodeJSON<T: Decodable>(_ data: Data, as type: T.Type) -> LegacyRead<T> {
    do {
        return .read(try JSONDecoder().decode(T.self, from: data))
    } catch {
        LegacyReadLog.failed("keychain JSON decode of \(T.self)", code: 0)
        return .failed(.corrupt)
    }
}
