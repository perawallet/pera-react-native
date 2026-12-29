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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    BASE,
    ETHEREUM,
    familyHdAddress,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import {
    accountsChainAdapters,
    type KeystoreEntry,
    type RecoveredKeyRecord,
} from '../../chain-adapter'
import type { WalletAccount } from '../../models'
import {
    useAccountRecoveryStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
} from '../../store'
import type { FoundAccountNames } from '../foundAccountNames'
import {
    buildFoundAccounts,
    declineFoundAccounts,
    restoreFoundAccounts,
} from '../foundAccounts'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: vi.fn(),
        createPersistStorage: createMockPersistStorage,
    }
})

const entry = (
    id: string,
    type: string,
    metadata: Record<string, unknown> = {},
) => ({ id, type, metadata }) as unknown as KeystoreEntry

const SEED = entry('seed', 'seed', { scheme: 'bip39' })
const hdKey = (account: number, keyIndex: number) =>
    entry(`seed-acc${account}-idx${keyIndex}`, 'hd-derived-ed25519', {
        parentKeyId: 'seed',
        account,
        index: keyIndex,
    })
const rawKey = (id: string) => entry(id, 'ed25519')

// A stand-in for what a chain's `recoverKeyRecord` does with its own keys.
const recoverFake = (key: KeystoreEntry): RecoveredKeyRecord | undefined => {
    const { account, index } = (key.metadata ?? {}) as {
        account?: number
        index?: number
    }
    if (key.type === 'hd-derived-ed25519') {
        return {
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: account ?? 0, keyIndex: index ?? 0 },
            },
            entry: { address: `ADDR-${key.id}`, keyPairId: key.id },
        }
    }
    if (key.id.startsWith('raw-')) {
        return {
            custody: { kind: 'local', seed: null },
            entry: { address: `ADDR-${key.id}`, keyPairId: key.id },
        }
    }
    return undefined
}

const noNames: FoundAccountNames = new Map()

const build = (
    unreferencedKeys: KeystoreEntry[],
    options: { accounts?: WalletAccount[]; names?: FoundAccountNames } = {},
) =>
    buildFoundAccounts({
        unreferencedKeys,
        keys: [SEED, ...unreferencedKeys],
        accounts: options.accounts ?? [],
        names: options.names ?? noNames,
    })

const addressesOf = (accounts: WalletAccount[]) =>
    accounts.map(account => account.chains[FAKE_CHAIN_ID]?.address)

describe('buildFoundAccounts', () => {
    beforeEach(() => {
        const adapter = accountsChainAdapters.get(FAKE_CHAIN_ID)
        ;(
            adapter as { recoverKeyRecord?: typeof recoverFake }
        ).recoverKeyRecord = vi.fn(recoverFake)
    })

    test('builds an account from each key the chain recognises', () => {
        const found = build([hdKey(0, 0), rawKey('raw-1')])

        expect(addressesOf(found)).toEqual([
            'ADDR-seed-acc0-idx0',
            'ADDR-raw-1',
        ])
        expect(found[0].custody).toEqual({
            kind: 'local',
            seed: 'bip39',
            hd: { account: 0, keyIndex: 0 },
        })
    })

    test('skips a key the chain does not recognise', () => {
        expect(build([entry('stranger', 'ed25519')])).toEqual([])
    })

    test('skips a key whose recovery throws', () => {
        const adapter = accountsChainAdapters.get(FAKE_CHAIN_ID) as {
            recoverKeyRecord?: () => never
        }
        adapter.recoverKeyRecord = () => {
            throw new Error('bad key')
        }

        expect(build([rawKey('raw-1')])).toEqual([])
    })

    test('takes the name the quarantined blob gave the key', () => {
        const names: FoundAccountNames = new Map([
            [
                'raw-1',
                { name: 'Savings', position: 0, chainIds: [FAKE_CHAIN_ID] },
            ],
        ])

        const [found] = build([rawKey('raw-1')], { names })

        expect(found.name).toBe('Savings')
    })

    test('leaves the name empty for a key no blob named', () => {
        const [found] = build([rawKey('raw-1')])

        expect(found.name).toBe('')
    })

    test('orders named accounts by position, then the rest as the keystore lists them', () => {
        const names: FoundAccountNames = new Map([
            ['raw-b', { name: 'B', position: 0, chainIds: [FAKE_CHAIN_ID] }],
            ['raw-a', { name: 'A', position: 1, chainIds: [FAKE_CHAIN_ID] }],
        ])

        const found = build(
            [
                rawKey('raw-x'),
                rawKey('raw-a'),
                rawKey('raw-y'),
                rawKey('raw-b'),
            ],
            { names },
        )

        expect(addressesOf(found)).toEqual([
            'ADDR-raw-b',
            'ADDR-raw-a',
            'ADDR-raw-x',
            'ADDR-raw-y',
        ])
    })

    test('skips a key whose address an account already holds', () => {
        const held = buildTestAccount(
            TEST_CUSTODY.local,
            {
                [FAKE_CHAIN_ID]: {
                    address: 'ADDR-raw-1',
                    keyPairId: 'other-key',
                },
            },
            { id: 'held' },
        )

        expect(build([rawKey('raw-1')], { accounts: [held] })).toEqual([])
    })

    test('skips an HD position an account already holds', () => {
        getKeystoreStore().state.keys = [SEED, hdKey(0, 0)] as never
        const held = buildTestAccount(
            TEST_CUSTODY.hd,
            {
                [FAKE_CHAIN_ID]: {
                    address: 'ADDR-elsewhere',
                    keyPairId: 'seed-acc0-idx0',
                },
            },
            { id: 'held' },
        )

        expect(build([hdKey(0, 0)], { accounts: [held] })).toEqual([])
    })

    describe('while an account of the same HD wallet is held', () => {
        const heldKey = hdKey(0, 0)
        const held = buildTestAccount(
            TEST_CUSTODY.hd,
            {
                [FAKE_CHAIN_ID]: {
                    address: `ADDR-${heldKey.id}`,
                    keyPairId: heldKey.id,
                },
            },
            { id: 'held' },
        )
        const buildBesideHeld = (
            unreferencedKeys: KeystoreEntry[],
            names: FoundAccountNames = noNames,
        ) =>
            buildFoundAccounts({
                unreferencedKeys,
                keys: [SEED, heldKey, ...unreferencedKeys],
                accounts: [held],
                names,
            })

        test("skips the wallet's other keys", () => {
            expect(buildBesideHeld([hdKey(0, 1), hdKey(1, 0)])).toEqual([])
        })

        test('offers only the key a stored copy of the accounts named', () => {
            const names: FoundAccountNames = new Map([
                [
                    hdKey(0, 1).id,
                    { name: 'Savings', position: 0, chainIds: [FAKE_CHAIN_ID] },
                ],
            ])

            const found = buildBesideHeld([hdKey(0, 1), hdKey(0, 2)], names)

            expect(found.map(({ name }) => name)).toEqual(['Savings'])
        })

        test('offers a key that is not from an HD wallet', () => {
            expect(addressesOf(buildBesideHeld([rawKey('raw-1')]))).toEqual([
                'ADDR-raw-1',
            ])
        })

        test('offers the keys of another HD wallet no account is left of', () => {
            const otherWalletKey = entry(
                'other-acc0-idx1',
                'hd-derived-ed25519',
                { parentKeyId: 'other', account: 0, index: 1 },
            )

            expect(addressesOf(buildBesideHeld([otherWalletKey]))).toEqual([
                'ADDR-other-acc0-idx1',
            ])
        })
    })
})

describe('restoreFoundAccounts', () => {
    beforeEach(() => {
        useAccountsStore.setState({ accounts: [], preservedRecords: [] })
        useAccountRecoveryStore.getState().resetState()
        getKeystoreStore().state.keys = [
            rawKey('raw-1'),
            rawKey('raw-2'),
        ] as never
    })

    const offered = (id: string) =>
        buildTestAccount(
            TEST_CUSTODY.local,
            { [FAKE_CHAIN_ID]: { address: `ADDR-${id}`, keyPairId: id } },
            { id: `account-${id}`, name: id },
        )

    test('adds the offered accounts and clears the offer', () => {
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [offered('raw-1'), offered('raw-2')],
            keylessAccountIds: [],
        })

        const restored = restoreFoundAccounts()

        expect(restored).toHaveLength(2)
        expect(useAccountsStore.getState().accounts).toHaveLength(2)
        expect(useAccountRecoveryStore.getState().foundAccounts).toEqual([])
    })

    test('leaves out an account whose key has left the keystore', () => {
        getKeystoreStore().state.keys = [rawKey('raw-1')] as never
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [offered('raw-1'), offered('raw-2')],
            keylessAccountIds: [],
        })

        const restored = restoreFoundAccounts()

        expect(restored.map(({ name }) => name)).toEqual(['raw-1'])
    })

    test('leaves out an account whose key an account holds by now', () => {
        useAccountsStore.setState({
            accounts: [
                buildTestAccount(
                    TEST_CUSTODY.local,
                    {
                        [FAKE_CHAIN_ID]: {
                            address: 'ADDR-other',
                            keyPairId: 'raw-1',
                        },
                    },
                    { id: 'holder' },
                ),
            ],
        })
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [offered('raw-1')],
            keylessAccountIds: [],
        })

        expect(restoreFoundAccounts()).toEqual([])
    })

    test('leaves out an account whose key a preserved record names', () => {
        useAccountsStore.setState({
            accounts: [],
            preservedRecords: [
                {
                    raw: JSON.stringify({ keyPairId: 'raw-1' }),
                    storedVersion: 6,
                    reason: 'undecodable',
                },
            ],
        })
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [offered('raw-1'), offered('raw-2')],
            keylessAccountIds: [],
        })

        const restored = restoreFoundAccounts()

        expect(restored.map(({ name }) => name)).toEqual(['raw-2'])
    })
})

describe('declineFoundAccounts', () => {
    const offered = (id: string) =>
        buildTestAccount(
            TEST_CUSTODY.local,
            { [FAKE_CHAIN_ID]: { address: `ADDR-${id}`, keyPairId: id } },
            { id: `account-${id}`, name: id },
        )

    beforeEach(() => {
        useAccountsStore.setState({ accounts: [], preservedRecords: [] })
        useAccountRecoveryStore.getState().resetState()
        useFoundAccountDeclinesStore.getState().resetState()
        getKeystoreStore().state.keys = [
            rawKey('raw-1'),
            rawKey('raw-2'),
        ] as never
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [offered('raw-1'), offered('raw-2')],
            keylessAccountIds: [],
        })
    })

    test.each([{ until: 1_800_000_000_000 }, { until: null }])(
        'declines every offered key until $until and clears the offer',
        ({ until }) => {
            declineFoundAccounts(until)

            expect(
                useFoundAccountDeclinesStore.getState().declinedKeys,
            ).toEqual({ 'raw-1': until, 'raw-2': until })
            expect(useAccountRecoveryStore.getState().foundAccounts).toEqual([])
        },
    )

    test('leaves the keystore and the accounts untouched', () => {
        declineFoundAccounts(null)

        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toEqual([
            'raw-1',
            'raw-2',
        ])
        expect(useAccountsStore.getState().accounts).toEqual([])
    })
})

describe('buildFoundAccounts across chains', () => {
    const familyKey = (family: string, account: number, keyIndex: number) =>
        entry(`seed-${family}-${account}-${keyIndex}`, 'hd-derived', {
            parentKeyId: 'seed',
            family,
            account,
            index: keyIndex,
        })

    beforeEach(() => {
        registerChainFamilies([ALGORAND, ETHEREUM, BASE])
        for (const chainId of [ALGORAND, ETHEREUM, BASE]) {
            const family = chainId === ALGORAND ? 'algorand' : 'evm'
            Object.assign(accountsChainAdapters.get(chainId), {
                recoverKeyRecord: (key: KeystoreEntry) => {
                    const meta = (key.metadata ?? {}) as {
                        family?: string
                        account: number
                        index: number
                    }
                    if (meta.family !== family) return undefined
                    return {
                        custody: {
                            kind: 'local',
                            seed: 'bip39',
                            hd: { account: meta.account, keyIndex: meta.index },
                        },
                        entry: {
                            address: familyHdAddress(
                                family,
                                meta.account,
                                meta.index,
                            ),
                            keyPairId: key.id,
                        },
                    } satisfies RecoveredKeyRecord
                },
            })
        }
    })

    const buildAll = (
        unreferencedKeys: KeystoreEntry[],
        names: FoundAccountNames = noNames,
    ) =>
        buildFoundAccounts({
            unreferencedKeys,
            keys: [SEED, ...unreferencedKeys],
            accounts: [],
            names,
        })

    test('joins the keys of every chain at one HD position into one account on the default chains', () => {
        const found = buildAll([
            familyKey('algorand', 0, 0),
            familyKey('evm', 0, 0),
            familyKey('algorand', 0, 1),
        ])

        expect(found).toHaveLength(2)
        expect(Object.keys(found[0].chains)).toEqual([ALGORAND, ETHEREUM])
        expect(Object.keys(found[1].chains)).toEqual([ALGORAND])
    })

    test('offers an HD position only an EVM key remains for', () => {
        const found = buildAll([familyKey('evm', 2, 5)])

        expect(found).toHaveLength(1)
        expect(found[0].custody).toEqual({
            kind: 'local',
            seed: 'bip39',
            hd: { account: 2, keyIndex: 5 },
        })
        expect(Object.keys(found[0].chains)).toEqual([ETHEREUM])
    })

    test('enables the chains the blob named, not the defaults', () => {
        const names: FoundAccountNames = new Map([
            [
                'seed-evm-0-0',
                { name: 'Mixed', position: 0, chainIds: [BASE, ALGORAND] },
            ],
        ])

        const [found] = buildAll(
            [familyKey('algorand', 0, 0), familyKey('evm', 0, 0)],
            names,
        )

        expect(found.name).toBe('Mixed')
        expect(Object.keys(found.chains).sort()).toEqual([ALGORAND, BASE])
    })
})
