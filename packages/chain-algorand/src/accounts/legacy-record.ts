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

import type {
    AccountChains,
    AccountCustody,
    ChainAccount,
    DecodedLegacyRecord,
    HardwareWalletDetails,
} from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import type {
    AccountType,
    HDWalletDetails,
    MultiSigDetails,
} from './vocabulary'

/** `algo25` is what store v0-v3 called a standalone account. */
type LegacyAccountType = AccountType | 'algo25'

/** A custody as store v0-v3 could persist it: a standalone account's seed was `algo25`. */
type LegacyCustody = AccountCustody | { kind: 'local'; seed: 'algo25' }

/** An account as store v0-v4 persisted it: the legacy fields are Algorand's, beside a `custody` and `chains` that may be absent or stale. */
type LegacyRecord = {
    address?: unknown
    keyPairId?: unknown
    type?: LegacyAccountType
    custody?: LegacyCustody
    chains?: AccountChains
    hdWalletDetails?: HDWalletDetails
    hardwareDetails?: HardwareWalletDetails
    multisigDetails?: MultiSigDetails
}

const asLegacyRecord = (raw: unknown): Optional<LegacyRecord> =>
    typeof raw === 'object' && raw !== null ? (raw as LegacyRecord) : undefined

const entryOf = (record: LegacyRecord): Optional<ChainAccount> => {
    if (typeof record.address !== 'string') return undefined
    const { multisigDetails } = record
    return {
        address: record.address,
        ...(typeof record.keyPairId === 'string'
            ? { keyPairId: record.keyPairId }
            : {}),
        ...(multisigDetails
            ? {
                  native: {
                      family: 'algorand' as const,
                      multisig: {
                          version: multisigDetails.version,
                          threshold: multisigDetails.threshold,
                          addresses: [...multisigDetails.addresses],
                      },
                  },
              }
            : {}),
    }
}

/**
 * `undefined` for a shape that can't keep its kind without inventing an HD
 * index or a device. A record missing only its key or multisig parameters
 * keeps its kind without them; the multisig backfill heals the parameters.
 */
const custodyFromType = (record: LegacyRecord): Optional<AccountCustody> => {
    switch (record.type) {
        case 'algo25':
        case 'standalone': {
            return { kind: 'local', seed: null }
        }
        case 'quantum': {
            return { kind: 'local', seed: 'quantum' }
        }
        case 'hdWallet': {
            if (!record.hdWalletDetails) return undefined
            const { account, keyIndex } = record.hdWalletDetails
            return { kind: 'local', seed: 'bip39', hd: { account, keyIndex } }
        }
        case 'hardware': {
            if (!record.hardwareDetails) return undefined
            const { accountIndex, ...device } = record.hardwareDetails
            return { kind: 'hardware', device, accountIndex }
        }
        case 'multisig':
        case 'watch': {
            return { kind: record.type }
        }
        default: {
            return undefined
        }
    }
}

const currentCustody = (custody: LegacyCustody): AccountCustody =>
    custody.kind === 'local' && custody.seed === 'algo25'
        ? { kind: 'local', seed: null }
        : (custody as AccountCustody)

/**
 * An existing `custody` wins over a contradicting `type`, and existing chain
 * entries over the top-level fields. A record whose kind doesn't decode
 * becomes a watch account with no key, since a key left on it would read as
 * signable; the user keeps its address and balance either way, and the record
 * is reported as downgraded.
 */
export const decodeAlgorandLegacyRecord = (
    raw: unknown,
): Optional<DecodedLegacyRecord> => {
    const record = asLegacyRecord(raw)
    if (!record) return undefined
    const entry = record.chains?.[ALGORAND_CHAIN_ID] ?? entryOf(record)
    if (!entry) return undefined
    const custody = record.custody
        ? currentCustody(record.custody)
        : custodyFromType(record)
    if (custody) {
        // Only a local account signs with a key of its own.
        const { keyPairId, ...keyless } = entry
        return {
            record: {
                custody,
                chains: {
                    ...record.chains,
                    [ALGORAND_CHAIN_ID]:
                        custody.kind === 'local' && keyPairId
                            ? { ...keyless, keyPairId }
                            : keyless,
                },
            },
            isDowngraded: false,
        }
    }
    return {
        record: {
            custody: { kind: 'watch' },
            chains: { [ALGORAND_CHAIN_ID]: { address: entry.address } },
        },
        isDowngraded: true,
    }
}
