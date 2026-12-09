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

enum KeychainFixture {

    /// What to do to the algo25 account's key, to check each read outcome reaches the import.
    enum KeyFault: String {
        case none, missing, wrongLength, locked
    }

    static func generate(includeAuthState: Bool, keyFault: KeyFault = .none) throws {
        if includeAuthState {
            try writePin()
            try writeBiometricFlag()
        }
        try writeAlgo25SecretKey(fault: keyFault)
        try writeHdWalletSeed()
        try writeHdAddressKeys()
    }

    /// One item sealed behind Face ID, as Pera 6 kept some secrets, to check the wipe removes it without a prompt.
    /// Reading its attributes needs no authentication, so the wiper lists it like any other item. Only when biometrics
    /// are enrolled: adding the item fails otherwise.
    static func generateBiometryGatedItem() throws {
        guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return }
        let accessControl = try biometryAccessControl()
        try write(
            service: LegacyMigrationConstants.KeychainService.biometricStorage,
            account: "fixture.biometry-gated",
            data: Data("gated".utf8),
            accessControl: accessControl
        )
    }

    private static func biometryAccessControl() throws -> SecAccessControl {
        var error: Unmanaged<CFError>?
        guard let accessControl = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            .biometryAny,
            &error
        ) else {
            throw LegacyMigrationError.keychain(errSecParam, "SecAccessControlCreateWithFlags")
        }
        return accessControl
    }

    private static func writePin() throws {
        try write(
            service: LegacyMigrationConstants.KeychainService.tokenPrivate,
            account: LegacyMigrationConstants.KeychainAccount.pinCode,
            data: Data(FixtureIdentities.pinDigits.utf8)
        )
    }

    private static func writeBiometricFlag() throws {
        try write(
            service: LegacyMigrationConstants.KeychainService.tokenPrivate,
            account: LegacyMigrationConstants.KeychainAccount.biometricFlag,
            data: Data("ok".utf8)
        )
    }

    private static func writeAlgo25SecretKey(fault: KeyFault) throws {
        let service = LegacyMigrationConstants.KeychainService.tokenPrivate
        let account = LegacyMigrationConstants.KeychainAccount.privateKeyPrefix
            + FixtureIdentities.algo25ValidAddress
        let sk = FixtureIdentities.hexToData(FixtureIdentities.algo25ValidSk64Hex)
        switch fault {
        case .none:
            try write(service: service, account: account, data: sk)
        case .missing:
            try delete(service: service, account: account)
        case .wrongLength:
            try write(service: service, account: account, data: sk.prefix(32))
        case .locked:
            // The reader never prompts, so an item sealed behind Face ID reads as locked.
            guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
                throw LegacyMigrationError.simulator(
                    "keyFault 'locked' needs Face ID enrolled: Features > Face ID > Enrolled in the simulator"
                )
            }
            try write(service: service, account: account, data: sk, accessControl: try biometryAccessControl())
        }
    }

    private static func writeHdWalletSeed() throws {
        let entropy = FixtureIdentities.hexToData(FixtureIdentities.hdWalletEntropyHex)
        let envelope: [String: Any] = [
            "id": FixtureIdentities.hdWalletId,
            "entropy": entropy.base64EncodedString(),
        ]
        try write(
            service: LegacyMigrationConstants.KeychainService.hdwallet,
            account: LegacyMigrationConstants.KeychainAccount.hdWalletPrefix
                + FixtureIdentities.hdWalletId,
            data: try JSONSerialization.data(withJSONObject: envelope)
        )
    }

    private static func writeHdAddressKeys() throws {
        let hdKeys: [(address: String, sk64Hex: String)] = [
            (FixtureIdentities.hdKey0Address, FixtureIdentities.hdKey0Sk64Hex),
            (FixtureIdentities.hdKey1Address, FixtureIdentities.hdKey1Sk64Hex),
            (FixtureIdentities.hdKey2Address, FixtureIdentities.hdKey2Sk64Hex),
        ]
        for key in hdKeys {
            let sk = FixtureIdentities.hexToData(key.sk64Hex)
            let publicKey = sk.suffix(32)
            let envelope: [String: Any] = [
                "walletId": FixtureIdentities.hdWalletId,
                "address": key.address,
                "publicKey": Data(publicKey).base64EncodedString(),
                "privateKey": sk.base64EncodedString(),
            ]
            try write(
                service: LegacyMigrationConstants.KeychainService.hdwallet,
                account: LegacyMigrationConstants.KeychainAccount.hdAddressPrefix
                    + FixtureIdentities.hdWalletId + "." + key.address,
                data: try JSONSerialization.data(withJSONObject: envelope)
            )
        }
    }

    private static func delete(service: String, account: String) throws {
        guard let accessGroup = LegacyKeychainAccessGroup.resolve() else {
            throw LegacyMigrationError.keychain(errSecMissingEntitlement, "resolve Pera 6 access group")
        }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
        ]
        SecItemDelete(query as CFDictionary)
    }

    private static func write(
        service: String,
        account: String,
        data: Data,
        accessControl: SecAccessControl? = nil
    ) throws {
        guard let accessGroup = LegacyKeychainAccessGroup.resolve() else {
            throw LegacyMigrationError.keychain(errSecMissingEntitlement, "resolve Pera 6 access group")
        }
        let deleteQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
        ]
        SecItemDelete(deleteQuery as CFDictionary)

        var addQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecValueData as String: data,
        ]
        if let accessControl {
            addQuery[kSecAttrAccessControl as String] = accessControl
        } else {
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
        }
        let status = SecItemAdd(addQuery as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw LegacyMigrationError.keychain(
                status,
                "SecItemAdd(service=\(service), account=\(account))"
            )
        }
    }
}
