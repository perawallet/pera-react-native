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

import type { Optional } from '@perawallet/wallet-core-shared'
import type {
    AccountKindId,
    WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    BackupAccountType,
    chainBackupKind,
    SecureBackupAccountKind,
    SecureBackupErrorReason,
    SecureBackupImportError,
    type BackupChainAdapter,
    type ImportFromSeed,
    type SecureBackupAccount,
} from '@perawallet/wallet-core-backup'
import type { ChainKeyStore } from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixtureDerivation,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const KEY_KIND = chainBackupKind('fixtureKey')
const HD_KIND = chainBackupKind('fixtureHd')

const HD_DERIVATION_TYPE = 1
const RECOVERY_WORD_COUNT = 12
const HEX_KEY = /^(?:[0-9a-f]{64}|[0-9a-f]{128})$/i

// Made up, like the chain id. A cast, since `accountKindId` would load the
// accounts package into the backup suite.
const kindId = (id: string): AccountKindId => id as AccountKindId

const deriveAt = (
    kms: ChainKeyStore,
    seedKeyId: string,
    account: number,
    keyIndex: number,
) =>
    // Only the address is read, so no discovery walk shares this key.
    // oxlint-disable-next-line pera/hd-derive-claimed
    fixtureDerivation.deriveAccount(kms, seedKeyId, account, keyIndex, {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'mainnet',
    })

const addressOf = (account: WalletAccount): Optional<string> =>
    account.chains[FIXTURE_CHAIN_ID]?.address

const accountFor = (
    address: string,
    name: string,
    keyPairId: Optional<string>,
): WalletAccount => ({
    id: `fx-${address}`,
    name,
    custody:
        keyPairId === undefined
            ? { kind: 'watch' }
            : { kind: 'local', seed: null },
    chains: { [FIXTURE_CHAIN_ID]: { address, keyPairId } },
})

const importFromSeed: ImportFromSeed = async ({ address, name }) =>
    accountFor(address, name ?? '', `fx-import-${address}`)

const importSecureBackupAccount = async (
    account: SecureBackupAccount,
): Promise<WalletAccount> =>
    accountFor(
        account.address,
        account.name ?? '',
        account.privateKey ? `fx-import-${account.address}` : undefined,
    )

const serializeAccount: BackupChainAdapter['serializeAccount'] = (
    account,
    { updatedAt, hd },
) => {
    const address = addressOf(account)
    if (!address) return null
    const customName = account.name
    const { custody } = account

    switch (custody.kind) {
        case 'watch': {
            return {
                type: BackupAccountType.watch,
                address,
                customName,
                updatedAt,
            }
        }
        case 'hardware': {
            return {
                type: BackupAccountType.hardware,
                address,
                deviceId: custody.device.deviceId,
                deviceName: custody.device.deviceName,
                accountIndex: custody.accountIndex,
                manufacturer: custody.device.manufacturer,
                transportType: custody.device.transportType,
                customName,
                updatedAt,
            }
        }
        case 'multisig': {
            const native = account.chains[FIXTURE_CHAIN_ID]?.native
            const multisig =
                native?.family === 'fixture' ? native.multisig : undefined
            if (!multisig) return null
            return {
                type: BackupAccountType.multisig,
                address,
                participantAddresses: multisig.addresses,
                threshold: multisig.threshold,
                version: multisig.version,
                customName,
                updatedAt,
            }
        }
        case 'local': {
            if (custody.seed !== 'bip39') {
                return { type: KEY_KIND, address, customName, updatedAt }
            }
            if (!hd) return null
            return {
                type: HD_KIND,
                address,
                seedFirstDerivedAddress: hd.seedFirstDerivedAddress,
                publicKey: hd.publicKeyHex,
                account: custody.hd.account,
                change: 0,
                keyIndex: custody.hd.keyIndex,
                derivationType: HD_DERIVATION_TYPE,
                customName,
                updatedAt,
            }
        }
    }
}

const fromBase64Json = <T>(encoded: string): T => JSON.parse(atob(encoded)) as T

export const fixtureBackupAdapter: Complete<BackupChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    seedReference: async (kms, seedKeyId) =>
        (await deriveAt(kms, seedKeyId, 0, 0)).address,
    publicKeyHexOf: address => address.replace(/^t?fx/, ''),
    deriveHdAccount: (kms, seedKeyId, { account, keyIndex }) =>
        deriveAt(kms, seedKeyId, account, keyIndex),
    serializeAccount,
    localKindOf: type => {
        if (type === KEY_KIND) return { seed: null, isHd: false }
        if (type === HD_KIND) return { seed: 'bip39', isHd: true }
        return undefined
    },
    kindIdOf: type => {
        if (type === KEY_KIND || type === HD_KIND) return kindId('fx-local')
        return type === BackupAccountType.hdSeed
            ? undefined
            : kindId(`fx-${type}`)
    },
    serializeMnemonicSecret: (account, mnemonic) => {
        const address = addressOf(account)
        const { custody } = account
        if (!address || custody.kind !== 'local' || custody.seed === 'bip39') {
            return null
        }
        return { type: KEY_KIND, mnemonic, address }
    },
    useImportFromSeed: () => importFromSeed,
    decodePrivateKey: (raw, options) => {
        if (HEX_KEY.test(raw)) {
            return Uint8Array.from({ length: raw.length / 2 }, (_, index) =>
                Number.parseInt(raw.slice(index * 2, index * 2 + 2), 16),
            )
        }
        if (!options?.allowCommaSeparated) return null
        const bytes = raw.split(',').map(Number)
        const isKey =
            (bytes.length === 32 || bytes.length === 64) &&
            bytes.every(byte => Number.isInteger(byte) && byte < 256)
        return isKey ? Uint8Array.from(bytes) : null
    },
    // The fixture's file is base64 JSON with nothing to decrypt: any phrase of
    // the right length opens it.
    secureBackup: {
        recoveryWordCount: RECOVERY_WORD_COUNT,
        parseEnvelope: raw => {
            try {
                return fromBase64Json(raw)
            } catch {
                throw new SecureBackupImportError(
                    SecureBackupErrorReason.MalformedEnvelope,
                )
            }
        },
        decryptPayload: (envelope, recoveryIndices) => {
            if (recoveryIndices.length !== RECOVERY_WORD_COUNT) {
                throw new SecureBackupImportError(
                    SecureBackupErrorReason.InvalidRecoveryKey,
                )
            }
            const rows = fromBase64Json<{ address: string; name?: string }[]>(
                envelope.ciphertext,
            )
            return {
                accounts: rows.map(row => ({
                    address: row.address,
                    name: row.name ?? null,
                    kind: SecureBackupAccountKind.Watch,
                    privateKey: null,
                })),
                unreadableAccountCount: 0,
                providerName: null,
                deviceId: null,
            }
        },
        partitionImportable: (accounts, existing) => {
            const held = new Set(existing.map(addressOf))
            const isValid = (account: SecureBackupAccount) =>
                fixtureCodec.isValid(account.address)
            return {
                importable: accounts.filter(
                    account => isValid(account) && !held.has(account.address),
                ),
                alreadyImported: accounts.filter(account =>
                    held.has(account.address),
                ),
                unsupported: accounts.filter(account => !isValid(account)),
            }
        },
        useImportAccount: () => importSecureBackupAccount,
    } satisfies Complete<NonNullable<BackupChainAdapter['secureBackup']>>,
}
