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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const { accountsStoreMock, keystoreMock, gateMock } = vi.hoisted(() => ({
    accountsStoreMock: {
        accounts: [] as WalletAccount[],
        preservedRecords: [] as { raw: string }[],
    },
    keystoreMock: {
        ids: new Set<string>(),
        parents: new Map<string, string>(),
        entropySeeds: new Set<string>(),
    },
    gateMock: {
        removedKeyAddresses: [] as string[],
        legacyImportResults: {} as Record<string, string>,
    },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: { getState: () => accountsStoreMock },
    isNamedByPreservedRecord: (value: string, records: { raw: string }[]) =>
        records.some(({ raw }) => raw.includes(JSON.stringify(value))),
    chainAccountOf: (account: WalletAccount, chainId: string) =>
        account.chains[chainId as 'algorand'],
    isWatchAccount: (account: { custody?: { kind?: string } }) =>
        account.custody?.kind === 'watch',
}))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    hasSecret: (id: string) => keystoreMock.ids.has(id),
    getSecretMetadata: (id: string) => {
        const parentKeyId = keystoreMock.parents.get(id)
        return parentKeyId ? { parentKeyId } : {}
    },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({
        state: {
            keys: [...keystoreMock.entropySeeds].map(seedId => ({
                id: `entropy-${seedId}`,
                type: 'secret-key',
                metadata: { parentKeyId: seedId, entropyKey: true },
            })),
        },
    }),
}))

vi.mock('../../store', () => ({
    useMigrationGateStore: { getState: () => gateMock },
}))

import {
    isRead,
    readAbsent,
    readFailed,
    readValue,
    type SecretKind,
} from '@perawallet/wallet-core-shared'
import { migrationChainAdapters } from '../../chain-adapter'
import {
    accountBlockReason,
    legacySecretInventoryOf,
    planLegacySecretDeletion,
    scrubLegacySecretInventory,
} from '../legacySecretPlan'

const legacySecretProof = vi.fn((copy: { kind: string }, keyId: string) => ({
    kind: (copy.kind === 'account-key' ? 'signing-key' : 'seed') as SecretKind,
    keyId,
    source: async () => readAbsent(),
    replacement: async () => readAbsent(),
}))

const keyOf = (fill: number) => readValue(new Uint8Array(32).fill(fill))

const localAccount = (address: string, seed: 'bip39' | null = null) =>
    ({
        id: `id-${address}`,
        custody: { kind: 'local', seed },
        chains: { algorand: { address, keyPairId: `kp-${address}` } },
    }) as unknown as WalletAccount

const watchAccount = (address: string) =>
    ({
        id: `id-${address}`,
        custody: { kind: 'watch' },
        chains: { algorand: { address } },
    }) as unknown as WalletAccount

const hold = (...addresses: string[]) => {
    for (const address of addresses) {
        keystoreMock.ids.add(`kp-${address}`)
        gateMock.legacyImportResults[address] = 'carried-over-with-key'
    }
}

const wallet = (walletId: string, addresses: string[]) => ({
    walletId,
    entropy: keyOf(5),
    keys: addresses.map(address => ({ address, privateKey: keyOf(7) })),
})

beforeEach(() => {
    accountsStoreMock.accounts = []
    keystoreMock.ids = new Set()
    keystoreMock.parents = new Map()
    keystoreMock.entropySeeds = new Set()
    gateMock.removedKeyAddresses = []
    gateMock.legacyImportResults = {}
    legacySecretProof.mockClear()
    migrationChainAdapters.reset()
    migrationChainAdapters.register({
        chainId: 'algorand',
        migrateAccount: vi.fn(),
        isKeylessAccount: vi.fn(),
        classifyAccountRoute: vi.fn(),
        recordLegacyAuthority: vi.fn(),
        legacyPreferenceFlags: () => ({}),
        legacySecretProof,
    })
})

describe('planLegacySecretDeletion', () => {
    describe('unread keys', () => {
        it.each([
            ['failed', readFailed('locked')],
            ['empty', readValue(new Uint8Array(0))],
        ])(
            'blocks on a %s single key, whatever else is proven',
            (_label, secretKey) => {
                accountsStoreMock.accounts = [localAccount('A')]
                hold('A')

                const plan = planLegacySecretDeletion(
                    {
                        accountKeys: [
                            { address: 'A', secretKey: keyOf(1) },
                            { address: 'B', secretKey },
                        ],
                        hdWallets: [],
                    },
                    'algorand',
                )

                expect(plan).toEqual({
                    status: 'blocked',
                    reason: 'keys-unread',
                    addresses: [],
                })
            },
        )

        it.each([
            ['entropy', { entropy: readFailed('corrupt') }],
            [
                'an address key',
                {
                    keys: [
                        { address: 'A', privateKey: readFailed('unavailable') },
                    ],
                },
            ],
            [
                'address keys under entropy that is not there',
                { entropy: readAbsent() },
            ],
        ])('blocks on unread HD %s', (_label, overrides) => {
            accountsStoreMock.accounts = [localAccount('A', 'bip39')]
            hold('A')

            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [],
                    hdWallets: [{ ...wallet('w1', ['A']), ...overrides }],
                },
                'algorand',
            )

            expect(plan).toMatchObject({
                status: 'blocked',
                reason: 'keys-unread',
            })
        })

        it('lets keys-unread win over every other reason', () => {
            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [
                        { address: 'A', secretKey: keyOf(1) },
                        { address: 'B', secretKey: readFailed('locked') },
                    ],
                    hdWallets: [],
                },
                'algorand',
            )

            expect(plan).toMatchObject({ reason: 'keys-unread' })
        })
    })

    describe('who owns a secret', () => {
        it.each([
            [
                'an account with no record and no result',
                () => {},
                'import-not-proven',
            ],
            [
                'a removed account that has a result',
                () => {
                    gateMock.legacyImportResults.A = 'carried-over-with-key'
                },
                'keyed-account-removed',
            ],
            [
                'a watch record',
                () => {
                    accountsStoreMock.accounts = [watchAccount('A')]
                },
                'keys-held-as-watch',
            ],
            [
                'a key the keystore lacks',
                () => {
                    accountsStoreMock.accounts = [localAccount('A')]
                    gateMock.legacyImportResults.A = 'carried-over-with-key'
                },
                'keys-missing-from-keystore',
            ],
            [
                'a result that proves no key',
                () => {
                    accountsStoreMock.accounts = [localAccount('A')]
                    keystoreMock.ids.add('kp-A')
                    gateMock.legacyImportResults.A = 'carried-over-without-key'
                },
                'import-not-proven',
            ],
        ])('blocks on %s', (_label, arrange, reason) => {
            arrange()

            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [{ address: 'A', secretKey: keyOf(1) }],
                    hdWallets: [],
                },
                'algorand',
            )

            expect(plan).toEqual({
                status: 'blocked',
                reason,
                addresses: ['A'],
            })
        })

        it('accepts a key already in the keystore and verified', () => {
            accountsStoreMock.accounts = [localAccount('A')]
            hold('A')
            gateMock.legacyImportResults.A = 'skipped-existing-verified'

            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [{ address: 'A', secretKey: keyOf(1) }],
                    hdWallets: [],
                },
                'algorand',
            )

            expect(plan).toMatchObject({ status: 'ready', discarded: 0 })
        })

        it('names the earlier reason when several accounts block differently', () => {
            accountsStoreMock.accounts = [watchAccount('B')]

            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [
                        { address: 'A', secretKey: keyOf(1) },
                        { address: 'B', secretKey: keyOf(2) },
                    ],
                    hdWallets: [],
                },
                'algorand',
            )

            expect(plan).toEqual({
                status: 'blocked',
                reason: 'import-not-proven',
                addresses: ['A', 'B'],
            })
        })
    })

    describe('what it proves and what it only lists', () => {
        it('gives a held single key one proof against its signing key', () => {
            accountsStoreMock.accounts = [localAccount('A')]
            hold('A')
            const secretKey = keyOf(1)

            const plan = planLegacySecretDeletion(
                { accountKeys: [{ address: 'A', secretKey }], hdWallets: [] },
                'algorand',
            )

            expect(plan).toMatchObject({
                status: 'ready',
                refs: [{ kind: 'account-key', address: 'A' }],
                discarded: 0,
            })
            expect(legacySecretProof).toHaveBeenCalledWith(
                { kind: 'account-key', bytes: secretKey.value },
                'kp-A',
            )
        })

        it('lists a discarded key with no proof, and counts it', () => {
            gateMock.removedKeyAddresses = ['A']

            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [{ address: 'A', secretKey: keyOf(1) }],
                    hdWallets: [],
                },
                'algorand',
            )

            expect(plan).toEqual({
                status: 'ready',
                proofs: [],
                refs: [{ kind: 'account-key', address: 'A' }],
                discarded: 1,
            })
        })

        it('gives two accounts of one wallet one seed proof and three refs', () => {
            accountsStoreMock.accounts = [
                localAccount('A', 'bip39'),
                localAccount('B', 'bip39'),
            ]
            hold('A', 'B')
            keystoreMock.parents = new Map([
                ['kp-A', 'seed-1'],
                ['kp-B', 'seed-1'],
            ])
            keystoreMock.ids.add('seed-1')
            keystoreMock.entropySeeds = new Set(['seed-1'])

            const plan = planLegacySecretDeletion(
                { accountKeys: [], hdWallets: [wallet('w1', ['A', 'B'])] },
                'algorand',
            )

            expect(plan).toMatchObject({
                status: 'ready',
                refs: [
                    { kind: 'hd-wallet', walletId: 'w1' },
                    { kind: 'hd-address-key', walletId: 'w1', address: 'A' },
                    { kind: 'hd-address-key', walletId: 'w1', address: 'B' },
                ],
                discarded: 0,
            })
            expect(legacySecretProof).toHaveBeenCalledTimes(1)
            expect(legacySecretProof.mock.calls[0][0].kind).toBe('hd-wallet')
        })

        it('blocks a wallet when any one of its accounts is not held', () => {
            accountsStoreMock.accounts = [localAccount('A', 'bip39')]
            hold('A')
            keystoreMock.parents = new Map([['kp-A', 'seed-1']])
            keystoreMock.ids.add('seed-1')
            keystoreMock.entropySeeds = new Set(['seed-1'])

            const plan = planLegacySecretDeletion(
                { accountKeys: [], hdWallets: [wallet('w1', ['A', 'B'])] },
                'algorand',
            )

            expect(plan).toEqual({
                status: 'blocked',
                reason: 'import-not-proven',
                addresses: ['B'],
            })
        })

        it('lists a wallet whose accounts were all discarded, without a proof', () => {
            gateMock.removedKeyAddresses = ['A']

            const plan = planLegacySecretDeletion(
                { accountKeys: [], hdWallets: [wallet('w1', ['A'])] },
                'algorand',
            )

            expect(plan).toMatchObject({ status: 'ready', discarded: 2 })
            expect(legacySecretProof).not.toHaveBeenCalled()
        })

        it('blocks entropy that no account carries over', () => {
            const plan = planLegacySecretDeletion(
                { accountKeys: [], hdWallets: [wallet('w1', [])] },
                'algorand',
            )

            expect(plan).toMatchObject({
                status: 'blocked',
                reason: 'import-not-proven',
            })
        })

        it('gives an absent key no ref and no proof', () => {
            const plan = planLegacySecretDeletion(
                {
                    accountKeys: [{ address: 'A', secretKey: readAbsent() }],
                    hdWallets: [
                        {
                            walletId: 'w1',
                            entropy: readAbsent(),
                            keys: [{ address: 'B', privateKey: readAbsent() }],
                        },
                    ],
                },
                'algorand',
            )

            expect(plan).toEqual({
                status: 'ready',
                proofs: [],
                refs: [],
                discarded: 0,
            })
        })
    })
})

describe('accountBlockReason', () => {
    it('returns null for a discarded address with no record or a watch record', () => {
        gateMock.removedKeyAddresses = ['A']

        expect(accountBlockReason('A', undefined, 'algorand')).toBeNull()
        expect(
            accountBlockReason('A', watchAccount('A'), 'algorand'),
        ).toBeNull()
    })
})

describe('legacySecretInventoryOf and scrubLegacySecretInventory', () => {
    it('leaves absent keys out, shares the payload buffers and zeroes them', () => {
        const kept = { address: 'A', secretKey: keyOf(1) }
        const inventory = legacySecretInventoryOf({
            accounts: [kept, { address: 'B', secretKey: readAbsent() }],
            hdSeeds: [wallet('w1', ['A'])],
        } as never)

        expect(inventory.accountKeys).toEqual([kept])

        scrubLegacySecretInventory(inventory)

        expect(isRead(kept.secretKey) && kept.secretKey.value[0]).toBe(0)
        const [first] = inventory.hdWallets
        expect(isRead(first.entropy) && first.entropy.value[0]).toBe(0)
        expect(
            isRead(first.keys[0].privateKey) &&
                first.keys[0].privateKey.value[0],
        ).toBe(0)
    })
})
