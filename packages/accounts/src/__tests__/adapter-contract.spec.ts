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

import { beforeAll, describe } from 'vitest'
import { Decimal } from 'decimal.js'
import { http, HttpResponse } from 'msw'
import type { ChainId, NetworkId } from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import {
    fixtureAccountPresentationAdapter,
    fixtureAccountsAdapter,
    seedFixtureAuthority,
} from '@perawallet/wallet-core-chain-fixture/accounts'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import {
    FIXTURE_NODE_URL,
    type FixtureNodeAccount,
    type FixtureNodeAsset,
    type FixtureNodePage,
} from '@perawallet/wallet-core-chain-fixture/node-client'
import { kmsCore } from '@perawallet/wallet-core-kms'
import {
    accountsChainAdapters,
    type AccountsChainAdapter,
    type LocalKeySeed,
    type MintedAccount,
    type SingleKeyAccountOps,
} from '../chain-adapter'
import { buildAccount } from '../credentials'
import type { WalletAccount } from '../models'
import type { AccountPresentationChainAdapter } from '../presentation-adapter'
import {
    accountPresentationContractTests,
    accountsContractTests,
    type AccountsContractFixtures,
} from './adapter-contract'

const address = (fill: string) => `fx${fill.repeat(40)}`
const FUNDED = address('a')
const EMPTY = address('b')

const account = (path: string, body: FixtureNodeAccount) =>
    http.get(`${FIXTURE_NODE_URL}/accounts/${path}`, () =>
        HttpResponse.json(body),
    )
const missing = (path: string) =>
    http.get(
        `${FIXTURE_NODE_URL}/accounts/${path}`,
        () => new HttpResponse(null, { status: 404 }),
    )

const funded = account(FUNDED, {
    balance: '2500000',
    assets: { [FIXTURE_TOKEN_ID]: '5' },
})

const token: FixtureNodeAsset = {
    id: FIXTURE_TOKEN_ID,
    name: 'Token',
    unitName: 'TKN',
    decimals: 2,
    totalSupply: '1000',
    creator: FUNDED,
    usdPrice: '2',
}

const history = (timestamp: number) =>
    http.get(`${FIXTURE_NODE_URL}/accounts/${FUNDED}/transactions`, () =>
        HttpResponse.json<FixtureNodePage>({
            transactions: [
                {
                    id: 'TX1',
                    from: FUNDED,
                    to: EMPTY,
                    assetId: FIXTURE_NATIVE_ASSET_ID,
                    amount: '1',
                    timestamp,
                },
            ],
        }),
    )

const walletAccount = (
    chainId: ChainId,
    id: string,
    accountAddress: string,
    custody: 'local' | 'watch' = 'local',
): WalletAccount =>
    custody === 'watch'
        ? {
              id,
              name: id,
              custody: { kind: 'watch' },
              chains: { [chainId]: { address: accountAddress } },
          }
        : {
              id,
              name: id,
              custody: {
                  kind: 'local',
                  seed: 'bip39',
                  hd: { account: 0, keyIndex: 0 },
              },
              chains: {
                  [chainId]: {
                      address: accountAddress,
                      keyPairId: `${id}-key`,
                  },
              },
          }

const fixturesOn = (chainId: ChainId): AccountsContractFixtures => ({
    scope: { chainId, networkId: 'mainnet' },
    codec: fixtureCodec,
    funded: {
        address: FUNDED,
        handlers: [funded],
        nativeAssetId: FIXTURE_NATIVE_ASSET_ID,
        nativeBalanceBaseUnits: new Decimal(2_500_000),
        heldAssetId: FIXTURE_TOKEN_ID,
    },
    empty: { address: EMPTY, handlers: [missing(EMPTY)] },
    activity: {
        active: FUNDED,
        inactive: EMPTY,
        handlers: [funded, missing(EMPTY)],
    },
    activityFailure: [
        http.get(
            `${FIXTURE_NODE_URL}/accounts/*`,
            () => new HttpResponse(null, { status: 503 }),
        ),
    ],
    signers: {
        signing: walletAccount(chainId, 'signing', FUNDED),
        watch: walletAccount(chainId, 'watch', EMPTY, 'watch'),
    },
    changeSignal: {
        addresses: [FUNDED],
        cursor: 100,
        changed: { handlers: [history(200)], nextCursor: 200 },
        unchanged: { handlers: [history(100)], nextCursor: 100 },
    },
    rootKey: new Uint8Array(64).fill(1),
    hdPath: {
        details: { account: 1, keyIndex: 3 },
        matching: "m/44'/9999'/1'/0/3",
        mismatched: "m/44'/9999'/1'/0/4",
        malformed: "m/44'/60'/1'/0/3",
    },
    history: {
        addresses: [FUNDED],
        assetId: FIXTURE_TOKEN_ID,
        period: 'one-day',
        handlers: [
            funded,
            http.get(`${FIXTURE_NODE_URL}/assets/${FIXTURE_TOKEN_ID}`, () =>
                HttpResponse.json(token),
            ),
        ],
        portfolio: [
            {
                timestamp: 0,
                usdValue: new Decimal(0),
                nativeValue: new Decimal('2.5'),
            },
        ],
        balance: [
            {
                timestamp: 0,
                amount: new Decimal('0.05'),
                usdValue: new Decimal('0.1'),
            },
        ],
    },
    acquisitionOrder: {
        address: FUNDED,
        handlers: [funded],
        expected: [[FIXTURE_TOKEN_ID, 0]],
    },
    holdingNative: {
        restricted: { family: 'fixture', isFrozen: true },
        unrestricted: { family: 'fixture', isFrozen: false },
    },
    delegated: {
        authAddress: address('d'),
        delegatedAddresses: [address('e'), address('f')],
        handlers: [
            http.get(
                `${FIXTURE_NODE_URL}/accounts/${address('d')}/delegates`,
                () =>
                    HttpResponse.json({
                        addresses: [address('e'), address('f')],
                    }),
            ),
        ],
        seedAuthority: (delegated, authority) =>
            seedFixtureAuthority(delegated, authority, fixtureScope()),
        accounts: {
            account: walletAccount(chainId, 'delegated', address('1')),
            auth: walletAccount(chainId, 'auth', address('2')),
            next: walletAccount(chainId, 'next', address('3')),
        },
    },
})

const hdKinds = fixtureAccountsAdapter.localKeyKinds.filter(kind => kind.isHd)

// The fixture's own single-key operations reach no key store, and the contract
// counts what the chain mints, so they get the runs below.
const hdOnlyAdapter: AccountsChainAdapter = {
    ...omitOptional<AccountsChainAdapter>(
        fixtureAccountsAdapter,
        'singleKeyAccounts',
    ),
    localKeyKinds: hdKinds,
}

accountsContractTests(() => hdOnlyAdapter, fixturesOn(FIXTURE_CHAIN_ID))
accountPresentationContractTests(
    () => fixtureAccountPresentationAdapter,
    () => hdOnlyAdapter,
    fixturesOn(FIXTURE_CHAIN_ID),
)

// The same chain with single-key accounts minted through `kmsCore`, which the
// suite stubs, and no authority to delegate.
const SINGLE_KEY_CHAIN_ID = 'fixturesk' as ChainId

const mintSingleKey = async (
    request: { seed: LocalKeySeed; id?: string; mnemonicIndices?: Uint16Array },
    networkId: NetworkId,
): Promise<MintedAccount> => {
    const minted = await kmsCore.createAlgo25Key({
        id: request.id,
        mnemonicIndices: request.mnemonicIndices,
    })
    return {
        account: buildAccount({
            custody: { kind: 'local', seed: null },
            chainId: SINGLE_KEY_CHAIN_ID,
            chains: {
                [SINGLE_KEY_CHAIN_ID]: {
                    address: fixtureCodec.fromPublicKey(minted.publicKey, {
                        scheme: TEST_SIGNING_SCHEMES.ed25519,
                        networkId,
                    }),
                    keyPairId: minted.signKeyId,
                },
            },
        }),
        seedKeyId: minted.seedKey.id,
        isNewSeed: true,
    }
}

const singleKeyAccounts: SingleKeyAccountOps = {
    create: (request, scope) => mintSingleKey(request, scope.networkId),
    importMnemonic: async ({ seed, mnemonicIndices }, scope, save) => {
        const minted = await mintSingleKey(
            { seed, mnemonicIndices },
            scope.networkId,
        )
        await save(minted)
        return minted.account
    },
    // The fixture phrase is all-zero indices; any other word breaks its checksum.
    isValidMnemonic: (_seed, mnemonicIndices) =>
        mnemonicIndices.every(index => index === 0),
    findAlternateImportKinds: async () => [],
}

const singleKeyAdapter: AccountsChainAdapter = {
    ...omitOptional<AccountsChainAdapter>(fixtureAccountsAdapter, 'authority'),
    chainId: SINGLE_KEY_CHAIN_ID,
    singleKeyAccounts,
}

accountsContractTests(() => singleKeyAdapter, {
    ...fixturesOn(SINGLE_KEY_CHAIN_ID),
    singleKey: { mnemonicIndices: new Uint16Array(25), handlers: [] },
})

// Every optional member left out, so the contract's refusal branches run too.
const minimalAdapter: AccountsChainAdapter = {
    ...omitOptional<AccountsChainAdapter>(
        fixtureAccountsAdapter,
        'hasUnreadHoldings',
        'fetchHoldingAcquisitionOrder',
        'describeHolding',
        'fetchPortfolioHistory',
        'fetchHoldingBalanceHistory',
        'fetchChangeSignal',
        'maxConcurrentStateReads',
        'createPublicKeyGetter',
        'duplicateRank',
        'decodeLegacyRecord',
        'decodeLegacyAuthority',
        'recoverKeyRecord',
        'multisigNative',
        'singleKeyAccounts',
        'revealPrivateKey',
        'parsePrivateKey',
        'formatPrivateKey',
        'authority',
        'backfillRecord',
    ),
    localKeyKinds: hdKinds,
}

describe('with every optional member left out', () => {
    // The runs above registered the whole fixture under this chain id.
    beforeAll(() => accountsChainAdapters.reset())

    accountsContractTests(() => minimalAdapter, fixturesOn(FIXTURE_CHAIN_ID))
    accountPresentationContractTests(
        () =>
            omitOptional<AccountPresentationChainAdapter>(
                fixtureAccountPresentationAdapter,
                'transitionLabel',
                'keyKindOptions',
            ),
        () => minimalAdapter,
        fixturesOn(FIXTURE_CHAIN_ID),
    )
})
