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
import { Decimal } from 'decimal.js'
import {
    accountKindId,
    InvalidHdPathError,
    type AccountMultisigNativeOps,
    type AccountsChainAdapter,
    type DecodedLegacyAuthority,
    type DecodedLegacyRecord,
    type LocalKeyKind,
    type RecoveredKeyRecord,
} from '@perawallet/wallet-core-accounts'
import type {
    AccountChainState,
    ChainHoldingNative,
    NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID, FIXTURE_NATIVE_ASSET_ID } from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import {
    findOnFixtureNode,
    requestFixtureNode,
    type FixtureNodeAccount,
    type FixtureNodeAsset,
    type FixtureNodePage,
} from '../node-client'
import { toDisplayUnits } from '../units'
import {
    fixtureAuthority,
    getFixtureAuthAccount,
    resolveFixtureSigner,
} from './authority'
import { fixtureSingleKeyAccounts } from './single-key'

const HD_PATH = /^m\/44'\/9999'\/(\d+)'\/0\/(\d+)$/
const HD_KEY_ID = /-fx-(\d+)-(\d+)$/
const RAW_KEY_ID = /^raw-/
const PRIVATE_KEY = /^[0-9a-f]{64}$/i
const { decimals } = fixtureDescriptor.nativeAsset

const findAccount = (address: string, signal?: AbortSignal) =>
    findOnFixtureNode<FixtureNodeAccount>(`/accounts/${address}`, { signal })

const readAccount = (address: string, signal?: AbortSignal) =>
    requestFixtureNode<FixtureNodeAccount>(`/accounts/${address}`, { signal })

const exists = async (address: string, signal?: AbortSignal) =>
    (await findAccount(address, signal)) !== undefined

const chainStateOf = (
    authorityAddress: Optional<string>,
    heldTokenCount: number,
): AccountChainState => ({
    family: 'fixture',
    authAddress: authorityAddress,
    heldTokenCount,
})

const holdingNative = (): ChainHoldingNative => ({
    family: 'fixture',
    isFrozen: false,
})

const addressFrom = (publicKey: Uint8Array, networkId: NetworkId): string =>
    fixtureCodec.fromPublicKey(publicKey, {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId,
    })

const multisigNative: Complete<AccountMultisigNativeOps> = {
    parametersOf: native =>
        native?.family === 'fixture' ? native.multisig : undefined,
    withParameters: (native, parameters) => ({
        family: 'fixture',
        label: native?.family === 'fixture' ? native.label : undefined,
        multisig: parameters,
    }),
}

const stringField = (raw: unknown, field: string): Optional<string> => {
    if (typeof raw !== 'object' || raw === null) return undefined
    const value = (raw as Record<string, unknown>)[field]
    return typeof value === 'string' ? value : undefined
}

// The shape a fixture account had before records held only custody and chains.
const decodeLegacyRecord = (raw: unknown): Optional<DecodedLegacyRecord> => {
    const address = stringField(raw, 'fixtureAddress')
    if (address === undefined) return undefined
    return {
        record: {
            custody: { kind: 'watch' },
            chains: { [FIXTURE_CHAIN_ID]: { address } },
        },
        isDowngraded: false,
    }
}

const decodeLegacyAuthority = (
    raw: unknown,
): Optional<DecodedLegacyAuthority> => {
    const unscoped = stringField(raw, 'fixtureAuthority')
    return unscoped === undefined ? undefined : { byScope: {}, unscoped }
}

const recoverKeyRecord: NonNullable<
    AccountsChainAdapter['recoverKeyRecord']
> = (key, _keys, scope): Optional<RecoveredKeyRecord> => {
    if (!key.publicKey) return undefined
    const entry = {
        address: addressFrom(new Uint8Array(key.publicKey), scope.networkId),
        keyPairId: key.id,
    }
    const hd = HD_KEY_ID.exec(key.id)
    if (hd) {
        return {
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: Number(hd[1]), keyIndex: Number(hd[2]) },
            },
            entry,
        }
    }
    return RAW_KEY_ID.test(key.id)
        ? { custody: { kind: 'local', seed: null }, entry }
        : undefined
}

export const fixtureAccountsAdapter: Complete<AccountsChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    fetchAccountState: async address => {
        const account = await readAccount(address)
        const balance = new Decimal(account.balance)
        const tokens = Object.entries(account.assets)

        return {
            nativeBalanceBaseUnits: balance,
            chainState: chainStateOf(account.authority, tokens.length),
            holdings: [
                {
                    assetId: FIXTURE_NATIVE_ASSET_ID,
                    amount: balance,
                    native: holdingNative(),
                },
            ].concat(
                tokens.map(([assetId, amount]) => ({
                    assetId,
                    amount: new Decimal(amount),
                    native: holdingNative(),
                })),
            ),
            observedCursor: null,
            unrefreshedHoldings: undefined,
        }
    },
    toChainState: ({ authorityAddress }) =>
        chainStateOf(authorityAddress ?? undefined, 0),
    summarizeChainState: chainState => ({
        reserveBalance: new Decimal(0),
        heldTokenCount:
            chainState.family === 'fixture' ? chainState.heldTokenCount : 0,
    }),
    hasUnreadHoldings: () => false,
    fetchHoldingAcquisitionOrder: async address => {
        const { assets } = await readAccount(address)
        return new Map(Object.keys(assets).map((id, index) => [id, index]))
    },
    describeHolding: native => ({
        restriction:
            native.family === 'fixture' && native.isFrozen
                ? 'transferBlocked'
                : null,
    }),
    fetchPortfolioHistory: async (addresses, _period, _scope, signal) => {
        const accounts = await Promise.all(
            addresses.map(address => readAccount(address, signal)),
        )
        const total = accounts.reduce(
            (sum, account) => sum.plus(account.balance),
            new Decimal(0),
        )
        return [
            {
                timestamp: 0,
                usdValue: new Decimal(0),
                nativeValue: toDisplayUnits(total, decimals),
            },
        ]
    },
    fetchHoldingBalanceHistory: async (
        address,
        assetId,
        _period,
        _scope,
        signal,
    ) => {
        const [account, asset] = await Promise.all([
            readAccount(address, signal),
            requestFixtureNode<FixtureNodeAsset>(`/assets/${assetId}`, {
                signal,
            }),
        ])
        const amount = toDisplayUnits(
            new Decimal(account.assets[assetId] ?? 0),
            asset.decimals,
        )
        return [
            {
                timestamp: 0,
                amount,
                usdValue: amount.times(asset.usdPrice ?? 0),
            },
        ]
    },
    fetchChangeSignal: async (addresses, _scope, cursor) => {
        const pages = await Promise.all(
            addresses.map(address =>
                requestFixtureNode<FixtureNodePage>(
                    `/accounts/${address}/transactions`,
                ),
            ),
        )
        const latest = Math.max(
            0,
            ...pages.flatMap(page =>
                page.transactions.map(transaction => transaction.timestamp),
            ),
        )
        return {
            changed: cursor === null || latest > cursor,
            cursor: Math.max(cursor ?? 0, latest),
        }
    },
    maxConcurrentStateReads: 4,
    accountExists: address => exists(address),
    checkActivity: async (addresses, _scope, signal) =>
        new Map(
            await Promise.all(
                addresses.map(
                    async address =>
                        [address, await exists(address, signal)] as const,
                ),
            ),
        ),
    createPublicKeyGetter:
        rootKey =>
        async ({ account, keyIndex }) => {
            const publicKey = new Uint8Array(32)
            publicKey.set([account, keyIndex])
            publicKey.set(rootKey.subarray(0, 30), 2)
            return publicKey
        },
    hdKeyPairId: (seedKeyId, { account, keyIndex }) =>
        `${seedKeyId}-fx-${account}-${keyIndex}`,
    assertHdPathMatches: (hdPath, index) => {
        const match = HD_PATH.exec(hdPath)
        if (!match) {
            throw new InvalidHdPathError(
                hdPath,
                'malformed',
                'not a fixturehex path',
            )
        }
        if (
            Number(match[1]) !== index.account ||
            Number(match[2]) !== index.keyIndex
        ) {
            throw new InvalidHdPathError(
                hdPath,
                'mismatch',
                'other coordinates',
            )
        }
    },
    localKeyKinds: [
        {
            seed: 'bip39',
            signingScheme: TEST_SIGNING_SCHEMES.ed25519,
            isHd: true,
            mnemonicWordCounts: [12, 24],
            typicalWordCounts: [12],
            isAutoDetected: true,
        } satisfies Complete<LocalKeyKind>,
        {
            seed: null,
            signingScheme: TEST_SIGNING_SCHEMES.ed25519,
            isHd: false,
            mnemonicWordCounts: [25],
            typicalWordCounts: [25],
            isAutoDetected: true,
        } satisfies Complete<LocalKeyKind>,
    ],
    duplicateRank: account => (account.custody.kind === 'watch' ? 0 : 1),
    kindIdOf: account => accountKindId(`fx-${account.custody.kind}`),
    decodeLegacyRecord,
    decodeLegacyAuthority,
    recoverKeyRecord,
    multisigNative,
    singleKeyAccounts: fixtureSingleKeyAccounts,
    revealPrivateKey: (keystore, keyPairId, domain) =>
        keystore.exportSecp256k1Key(keyPairId, domain),
    parsePrivateKey: input => {
        const hex = input.trim()
        // The message never carries the input, which is a secret.
        if (!PRIVATE_KEY.test(hex)) throw new Error('Invalid private key')
        return Uint8Array.from({ length: 32 }, (_, index) =>
            Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16),
        )
    },
    formatPrivateKey: privateKey =>
        Array.from(privateKey, byte => byte.toString(16).padStart(2, '0')).join(
            '',
        ),
    authority: fixtureAuthority,
    resolveSigner: resolveFixtureSigner,
    getAuthAccount: getFixtureAuthAccount,
    backfillRecord: account => account,
}
