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
import {
    DuplicateAccountError,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { fakeChildKey, fakeSeedKey } from '../../../__tests__/fakeKeystore'
import { FakeBackupKinds } from '../../../__tests__/fakeBackupAdapter'
import {
    createSecp256k1TestKeyStore,
    testKeystore,
} from '../../../__tests__/secp256k1TestKeyStore'
import { backupAdapterFor } from '../../../chain-adapter'
import { chainBackupKind } from '../../models'
import type { PulledAccount } from '../../restore/pullBackupItems'
import { UnsupportedBackupAccountTypeError } from '../../sync/types'
import { importCloudBackupAccounts } from '../importCloudBackupAccounts'
import {
    CREATED,
    createFakeImportDeps,
    deriveMultisigAddressMock,
    hardwareEntry,
    hdChainEntry,
    hdSeedEntry,
    hdWalletEntry,
    held,
    isValidAddressMock,
    LEDGER_DEVICE,
    registerCodec,
    storeAccounts,
    watchAccount,
    watchChainEntry,
    type FakeImportDeps,
} from './fakeImportDeps'

// Snapshot at call time: the import zeroes the index buffer in its `finally`,
// so inspecting the stored mock arg would only ever see zeros.
let submittedIndices: number[] | null = null

beforeEach(() => {
    vi.clearAllMocks()
    submittedIndices = null
})

/** What the store does: add the chain entry to the account, or create one. */
const storeCreatesAccountAt = (deps: FakeImportDeps, address: string) =>
    deps.actions.addChainAccount.mockImplementation(async () => {
        const account = {
            id: `acc-${address}`,
            address,
            custody: { kind: 'local', seed: 'bip39' },
            chains: { ethereum: { address } },
        } as unknown as WalletAccount
        storeAccounts(account)
        return account
    })

const createDeps = (
    options?: Parameters<typeof createFakeImportDeps>[0],
): FakeImportDeps => {
    const deps = createFakeImportDeps(options)
    const importStandalone = vi
        .mocked(deps.importAccount)
        .getMockImplementation()!
    vi.mocked(deps.importAccount).mockImplementation(async args => {
        submittedIndices = Array.from(args.mnemonicIndices)
        return importStandalone(args)
    })
    storeCreatesAccountAt(deps, '0xeth')
    return deps
}

const mnemonicEntry = (
    address: string,
    mnemonic = 'abandon ability able',
    customName: string | null = null,
): PulledAccount => ({
    address,
    group: address,
    addressPayload: {
        type: FakeBackupKinds.standalone,
        address,
        customName,
    },
    secretsPayload: {
        type: FakeBackupKinds.standalone,
        mnemonic,
        address,
    },
})

describe('importCloudBackupAccounts single accounts', () => {
    test('imports an algo25 account via the mnemonic import primitive', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            mnemonicEntry('ALGO25_ADDR', 'abandon ability able', 'My Algo25'),
        ])

        expect(submittedIndices).toEqual([0, 1, 2])
        expect(deps.importAccount).toHaveBeenCalledWith({
            mnemonicIndices: expect.any(Uint16Array),
            seed: null,
            replacesWatch: true,
            expectedAddress: 'ALGO25_ADDR',
            assertCanSave: expect.any(Function),
        })
        expect(deps.updateAccount).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'My Algo25' }),
        )
        expect(summary.imported).toBe(1)
        expect(summary.failed).toEqual([])
    })

    test('imports a quantum account through the same mnemonic primitive, at the address backed up', async () => {
        const deps = createDeps()
        vi.mocked(deps.importAccount).mockImplementation(async args => {
            submittedIndices = Array.from(args.mnemonicIndices)
            const account = held('PQ_LEGACY', {
                kind: 'local',
                seed: 'quantum',
            })
            storeAccounts(account)
            return [account]
        })

        const summary = await importCloudBackupAccounts(deps, [
            {
                address: 'PQ_LEGACY',
                group: 'PQ_LEGACY',
                addressPayload: {
                    type: FakeBackupKinds.quantum,
                    address: 'PQ_LEGACY',
                    customName: 'My PQ',
                },
                secretsPayload: {
                    type: FakeBackupKinds.quantum,
                    mnemonic: 'about above absent',
                    address: 'PQ_LEGACY',
                },
            },
        ])

        expect(submittedIndices).toEqual([3, 4, 5])
        expect(deps.importAccount).toHaveBeenCalledWith({
            mnemonicIndices: expect.any(Uint16Array),
            seed: 'quantum',
            replacesWatch: true,
            expectedAddress: 'PQ_LEGACY',
            assertCanSave: expect.any(Function),
        })
        expect(deps.updateAccount).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'PQ_LEGACY', name: 'My PQ' }),
        )
        expect(deps.updateAccount).toHaveBeenCalledTimes(1)
        expect(summary.imported).toBe(1)
        expect(summary.failed).toEqual([])
    })

    test('reports an account as not restored when the import brings back another address', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            mnemonicEntry('BACKED_UP'),
        ])

        expect(summary.imported).toBe(0)
        expect(summary.failed).toMatchObject([{ address: 'BACKED_UP' }])
    })

    test('records a mnemonic-backed account whose secret is missing as failed', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            { ...mnemonicEntry('ALGO25_ADDR'), secretsPayload: null },
        ])

        expect(deps.importAccount).not.toHaveBeenCalled()
        expect(summary.imported).toBe(0)
        expect(summary.failed).toHaveLength(1)
        expect(summary.failed[0].address).toBe('ALGO25_ADDR')
    })

    test('records a mnemonic that is not in the wordlist as failed', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            mnemonicEntry('ALGO25_ADDR', 'not a word'),
        ])

        expect(deps.importAccount).not.toHaveBeenCalled()
        expect(summary.imported).toBe(0)
        expect(summary.failed).toHaveLength(1)
        expect(summary.failed[0].address).toBe('ALGO25_ADDR')
    })

    test('appends a watch account to the store', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            watchAccount('WATCH_ADDR'),
        ])

        expect(deps.heldAccounts()).toEqual([
            expect.objectContaining({
                custody: { kind: 'watch' },
                chains: {
                    algorand: { address: 'WATCH_ADDR', ...CREATED },
                },
            }),
        ])
        expect(summary.imported).toBe(1)
    })

    test('rebuilds a hardware account from its device metadata', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            {
                address: 'LEDGER_ADDR',
                group: 'LEDGER_ADDR',
                addressPayload: {
                    type: 'hardware',
                    address: 'LEDGER_ADDR',
                    deviceId: 'DE:AD:BE:EF',
                    deviceName: 'Ledger Nano X',
                    accountIndex: 3,
                    manufacturer: 'ledger',
                    transportType: 'ble',
                    customName: 'My Ledger',
                },
                secretsPayload: null,
            },
        ])

        expect(deps.heldAccounts()).toContainEqual(
            expect.objectContaining({
                name: 'My Ledger',
                custody: {
                    kind: 'hardware',
                    device: {
                        manufacturer: 'ledger',
                        deviceId: 'DE:AD:BE:EF',
                        deviceName: 'Ledger Nano X',
                        transportType: 'ble',
                    },
                    accountIndex: 3,
                },
                chains: { algorand: { address: 'LEDGER_ADDR', ...CREATED } },
            }),
        )
        expect(summary.imported).toBe(1)
    })

    const multisigEntry: PulledAccount = {
        address: 'MSIG_ADDR',
        group: 'MSIG_ADDR',
        addressPayload: {
            type: 'multisig',
            address: 'MSIG_ADDR',
            participantAddresses: ['A', 'B'],
            threshold: 2,
            version: 1,
            customName: null,
        },
        secretsPayload: null,
    }

    test('rebuilds a multisig account from its participants', async () => {
        const deps = createDeps()
        deriveMultisigAddressMock.mockReturnValue('MSIG_ADDR')

        const summary = await importCloudBackupAccounts(deps, [multisigEntry])

        expect(deps.heldAccounts()).toContainEqual(
            expect.objectContaining({
                custody: { kind: 'multisig' },
                chains: {
                    algorand: {
                        address: 'MSIG_ADDR',
                        native: {
                            family: 'algorand',
                            multisig: {
                                version: 1,
                                threshold: 2,
                                addresses: ['A', 'B'],
                            },
                        },
                        ...CREATED,
                    },
                },
            }),
        )
        expect(summary.imported).toBe(1)
    })

    test('refuses a multisig account whose address does not re-derive', async () => {
        const deps = createDeps()
        const before = deps.heldAccounts()
        deriveMultisigAddressMock.mockReturnValue('SOMETHING_ELSE')

        const summary = await importCloudBackupAccounts(deps, [multisigEntry])

        expect(deps.heldAccounts()).toBe(before)
        expect(summary.imported).toBe(0)
        expect(summary.failed).toHaveLength(1)
        expect(summary.failed[0].address).toBe('MSIG_ADDR')
    })

    test("records an item of a kind the chain's adapter doesn't decode as that item's typed failure, importing the rest", async () => {
        const unknownKind = chainBackupKind('fixtureChainAccount')
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            {
                address: 'FIX_ADDR',
                group: 'FIX_ADDR',
                addressPayload: {
                    type: unknownKind,
                    address: 'FIX_ADDR',
                    customName: null,
                },
                secretsPayload: {
                    type: unknownKind,
                    mnemonic: 'abandon ability able',
                    address: 'FIX_ADDR',
                },
            },
            watchAccount('GOOD_ADDR'),
        ])

        expect(summary.imported).toBe(1)
        expect(summary.failed).toEqual([
            {
                address: 'FIX_ADDR',
                reason: new UnsupportedBackupAccountTypeError(
                    'fixtureChainAccount',
                    'algorand',
                ).message,
            },
        ])
        expect(deps.importAccount).not.toHaveBeenCalled()
    })

    test('refuses an item naming a parent seed for a kind the adapter decodes as a single key', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            {
                ...mnemonicEntry('ALGO25_ADDR'),
                addressPayload: {
                    type: FakeBackupKinds.standalone,
                    address: 'ALGO25_ADDR',
                    seedFirstDerivedAddress: 'FIRST',
                    publicKey: '00',
                    account: 0,
                    change: 0,
                    keyIndex: 0,
                    derivationType: 9,
                    customName: null,
                },
            },
        ])

        expect(summary.imported).toBe(0)
        expect(summary.failed).toHaveLength(1)
        expect(deps.importAccount).not.toHaveBeenCalled()
    })

    test('never derives an HD-shaped item whose kind the adapter does not decode', async () => {
        const unknownKind = chainBackupKind('fixtureHdAccount')
        const deps = createDeps()
        const before = deps.heldAccounts()

        const summary = await importCloudBackupAccounts(deps, [
            {
                address: 'FIRST',
                group: 'FIRST',
                addressPayload: {
                    type: unknownKind,
                    address: 'FIRST',
                    seedFirstDerivedAddress: 'FIRST',
                    publicKey: '00',
                    account: 0,
                    change: 0,
                    keyIndex: 0,
                    derivationType: 9,
                    customName: null,
                },
                secretsPayload: null,
            },
        ])

        expect(summary.imported).toBe(0)
        expect(summary.failed).toEqual([
            {
                address: 'FIRST',
                reason: new UnsupportedBackupAccountTypeError(
                    'fixtureHdAccount',
                    'algorand',
                ).message,
            },
        ])
        expect(
            backupAdapterFor('algorand').deriveHdAccount,
        ).not.toHaveBeenCalled()
        expect(deps.heldAccounts()).toBe(before)
    })
})

describe('importCloudBackupAccounts on another chain', () => {
    const FIXTURE_KEY_HEX =
        '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20'

    const standaloneKeyEntry = (
        secret: Partial<{ chain: string; privateKey: string }> | null = {},
    ): PulledAccount =>
        ({
            address: '0xkey',
            group: '0xkey',
            chain: 'ethereum',
            addressPayload: {
                type: 'standaloneKey',
                address: '0xkey',
                customName: 'Imported',
            },
            secretsPayload:
                secret === null
                    ? null
                    : {
                          type: 'standaloneKey',
                          chain: 'ethereum',
                          address: '0xkey',
                          privateKey: FIXTURE_KEY_HEX,
                          ...secret,
                      },
        }) as PulledAccount

    describe('a watch record listed before the account that signs', () => {
        const watching = (
            address: string,
            chain: 'algorand' | 'ethereum',
        ): PulledAccount => ({
            address,
            group: address,
            chain,
            addressPayload: { type: 'watch', address, customName: 'Watched' },
            secretsPayload: null,
        })
        const ledgerEthEntry = {
            ...hardwareEntry('0xledger', 'ethereum'),
            group: 'LEDGER_ALGO',
        }

        test.each([
            ['hdWallet', watching('ADDR-0-1', 'algorand'), hdWalletEntry()],
            ['hdChain', watching('0xeth', 'ethereum'), hdChainEntry()],
            ['hardware', watching('0xledger', 'ethereum'), ledgerEthEntry],
        ])(
            'restores the %s account and skips the watch entry, leaving its name',
            async (_kind, watch, signer) => {
                const deps = createDeps()

                const summary = await importCloudBackupAccounts(deps, [
                    watch,
                    hdSeedEntry(),
                    signer,
                ])

                expect(summary).toMatchObject({
                    imported: 1,
                    skippedDuplicate: 1,
                    failed: [],
                })
                expect(deps.heldAccounts()).toHaveLength(1)
                expect(deps.heldAccounts()[0]?.custody?.kind).not.toBe('watch')
                expect(deps.heldAccounts()[0]?.name).not.toBe('Watched')
            },
        )
    })

    test('gives a watch account the custody and name of the account that signs when it is pulled', async () => {
        const deps = createDeps({
            accounts: [
                {
                    id: 'watching',
                    name: 'Cold wallet',
                    custody: { kind: 'watch' },
                    chains: { ethereum: { address: '0xledger' } },
                },
            ],
        })
        const entry = hardwareEntry('0xledger', 'ethereum')

        await importCloudBackupAccounts(deps, [
            {
                ...entry,
                addressPayload: { ...entry.addressPayload, customName: 'Main' },
            } as PulledAccount,
        ])

        expect(deps.heldAccounts()).toMatchObject([
            { id: 'watching', name: 'Main', custody: { kind: 'hardware' } },
        ])
    })

    describe('a chain the account was on here before', () => {
        const algoEntry = { ...hdWalletEntry(), chain: 'algorand' as const }
        const ethEntry = { ...hdChainEntry(), wasHeld: true }
        const signingHere: WalletAccount = {
            id: 'here',
            name: 'Algo One',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 1 },
            },
            chains: { algorand: { address: 'ADDR-0-1', keyPairId: 'key' } },
        }

        const createHeldDeps = (accounts: WalletAccount[] = []) =>
            createDeps({ accounts, heldSeedIds: ['HELD'] })

        test('stays off when the account changes on another device', async () => {
            const deps = createHeldDeps([signingHere])

            const summary = await importCloudBackupAccounts(deps, [
                algoEntry,
                ethEntry,
            ])

            expect(deps.actions.addChainAccount).not.toHaveBeenCalled()
            expect(summary.failed).toEqual([])
        })

        test('is added when this device never had it', async () => {
            const deps = createHeldDeps([signingHere])

            await importCloudBackupAccounts(deps, [algoEntry, hdChainEntry()])

            expect(deps.actions.addChainAccount).toHaveBeenCalledTimes(1)
        })

        test('comes back with an account that is no longer here', async () => {
            const deps = createHeldDeps()

            await importCloudBackupAccounts(deps, [algoEntry, ethEntry])

            expect(deps.actions.addChainAccount).toHaveBeenCalledTimes(1)
        })
    })

    test('restores a watch record on several chains as one account when an account that signs holds one of them', async () => {
        const deps = createDeps()
        registerCodec('arbitrum')
        registerCodec('base')

        await importCloudBackupAccounts(deps, [
            ...(['ethereum', 'arbitrum', 'base'] as const).map(chain => ({
                address: '0xeth',
                group: '0xeth',
                chain,
                addressPayload: {
                    type: 'watch' as const,
                    address: '0xeth',
                    customName: 'Watched',
                },
                secretsPayload: null,
            })),
            hdSeedEntry(),
            hdChainEntry(),
        ])

        expect(deps.heldAccounts().map(({ chains }) => chains)).toEqual([
            { ethereum: { address: '0xeth' } },
            {
                arbitrum: { address: '0xeth', ...CREATED },
                base: { address: '0xeth', ...CREATED },
            },
        ])
    })

    describe('hdChain', () => {
        test('derives the account through the store at the stored position, against the seed the batch carried', async () => {
            const deps = createDeps()

            const summary = await importCloudBackupAccounts(deps, [
                hdSeedEntry(),
                hdChainEntry(),
            ])

            expect(deps.kms.persistHDMasterKey).toHaveBeenCalledTimes(1)
            const [[{ keyId }]] = vi.mocked(deps.kms.persistHDMasterKey).mock
                .calls
            expect(deps.actions.addChainAccount).toHaveBeenCalledWith(
                keyId,
                'ethereum',
                { account: 0, keyIndex: 1 },
                'Eth One',
                '0xeth',
                'created',
                undefined,
                true,
            )
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('counts nothing when the call only added the chain to an account already held', async () => {
            const existing = {
                id: 'held',
                address: 'ALGO',
                custody: { kind: 'local', seed: 'bip39' },
                chains: {},
            } as unknown as WalletAccount
            const deps = createDeps({ accounts: [existing] })
            deps.actions.addChainAccount.mockImplementation(async () => ({
                ...existing,
                chains: { ethereum: { address: '0xeth' } },
            }))

            const summary = await importCloudBackupAccounts(deps, [
                hdSeedEntry(),
                hdChainEntry(),
            ])

            expect(summary).toMatchObject({ imported: 0, failed: [] })
        })

        test('derives against a seed the device already holds when the batch has no seed', async () => {
            const deps = createDeps({ heldSeedIds: ['held-seed'] })

            const summary = await importCloudBackupAccounts(deps, [
                hdChainEntry(),
            ])

            expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
            expect(deps.actions.addChainAccount).toHaveBeenCalledWith(
                'held-seed',
                'ethereum',
                { account: 0, keyIndex: 1 },
                'Eth One',
                '0xeth',
                'created',
                undefined,
                true,
            )
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('derives an hdWallet item that arrives alone against the held seed too', async () => {
            const deps = createDeps({ heldSeedIds: ['held-seed'] })

            const summary = await importCloudBackupAccounts(deps, [
                hdWalletEntry(),
            ])

            expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
            expect(
                backupAdapterFor('algorand').deriveHdAccount,
            ).toHaveBeenCalledWith(
                deps.kms.keyStore,
                'held-seed',
                expect.objectContaining({ account: 0, keyIndex: 1 }),
            )
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('imports the chains of an account in the order its record lists them', async () => {
            const callOrder: string[] = []
            const deps = createDeps({
                adapter: {
                    deriveHdAccount: vi.fn(async () => {
                        callOrder.push('hdWallet')
                        return {
                            keyPairId: 'k',
                            publicKey: new Uint8Array([1]),
                            address: 'ADDR-0-1',
                        }
                    }),
                },
            })
            deps.actions.addChainAccount.mockImplementation(async () => {
                callOrder.push('hdChain')
                return { id: 'a', chains: { ethereum: { address: '0xeth' } } }
            })

            await importCloudBackupAccounts(deps, [
                hdChainEntry(),
                hdWalletEntry(),
                hdSeedEntry(),
            ])

            expect(callOrder).toEqual(['hdChain', 'hdWallet'])
        })

        test('merges an hdWallet item into the Ethereum-only account at its position', async () => {
            const holder = {
                id: 'eth-first',
                name: 'Eth first',
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 1 },
                },
                chains: {
                    ethereum: { address: '0xeth', keyPairId: 'eth-key' },
                },
            } as WalletAccount
            testKeystore.store = createSecp256k1TestKeyStore([
                fakeSeedKey('held-seed'),
                fakeChildKey('eth-key', 'held-seed'),
            ])
            const deps = createDeps({
                accounts: [holder],
                heldSeedIds: ['held-seed'],
            })

            const summary = await importCloudBackupAccounts(deps, [
                hdSeedEntry(),
                hdWalletEntry(),
            ])

            const stored = deps.heldAccounts()
            expect(stored).toHaveLength(1)
            expect(stored[0]).toMatchObject({
                id: 'eth-first',
                chains: {
                    ethereum: { address: '0xeth' },
                    algorand: { address: 'ADDR-0-1' },
                },
            })
            expect(summary.failed).toEqual([])
        })

        test('lands a held-seed wallet with no account of it as failed with the address, without aborting the batch', async () => {
            const deps = createDeps({ heldSeedIds: ['held-seed'] })
            deps.actions.addChainAccount.mockRejectedValueOnce(
                new Error('cannot derive'),
            )

            const summary = await importCloudBackupAccounts(deps, [
                hdChainEntry('0xfirst', 0),
                watchChainEntry('0xwatch'),
            ])

            expect(summary.failed).toEqual([
                { address: '0xfirst', reason: 'cannot derive' },
            ])
            expect(summary.imported).toBe(1)
        })

        test('fails an item the store refuses for deriving another address', async () => {
            const deps = createDeps()
            deps.actions.addChainAccount.mockRejectedValue(
                new Error(
                    'Derived address 0xother does not match expected 0xeth',
                ),
            )

            const summary = await importCloudBackupAccounts(deps, [
                hdSeedEntry(),
                hdChainEntry(),
            ])

            expect(summary.imported).toBe(0)
            expect(summary.failed).toEqual([
                {
                    address: '0xeth',
                    reason: expect.stringContaining('does not match'),
                },
            ])
        })

        test('counts a DuplicateAccountError from the store as skipped', async () => {
            const deps = createDeps()
            deps.actions.addChainAccount.mockRejectedValue(
                new DuplicateAccountError('0xeth'),
            )

            const summary = await importCloudBackupAccounts(deps, [
                hdSeedEntry(),
                hdChainEntry(),
            ])

            expect(summary).toMatchObject({
                imported: 0,
                skippedDuplicate: 1,
                failed: [],
            })
        })
    })

    describe('standaloneKey', () => {
        const importedKey = () =>
            ({
                id: 'imp',
                address: '0xkey',
                custody: { kind: 'local', seed: null },
                chains: { ethereum: { address: '0xkey' } },
            }) as unknown as WalletAccount

        const keyAccount = () =>
            ({
                ...importedKey(),
                chains: { ethereum: { address: '0xkey', keyPairId: 'raw' } },
            }) as WalletAccount

        test('hands the store the decoded key and zeroes those bytes afterwards', async () => {
            let handedOver: Uint8Array | undefined
            let atCall: number[] = []
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockImplementation(
                async (_chain: string, bytes: Uint8Array) => {
                    handedOver = bytes
                    atCall = Array.from(bytes)
                    storeAccounts(importedKey())
                    return importedKey()
                },
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
            ])

            expect(
                deps.actions.importAccountFromPrivateKey,
            ).toHaveBeenCalledWith(
                'ethereum',
                expect.any(Uint8Array),
                'Imported',
                '0xkey',
                {
                    enabledBy: 'created',
                    shouldDiscover: false,
                    replacesWatch: true,
                },
            )
            expect(atCall).toEqual(
                Array.from({ length: 32 }, (_, index) => index + 1),
            )
            expect(handedOver?.every(byte => byte === 0)).toBe(true)
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('zeroes the bytes when the store throws', async () => {
            let handedOver: Uint8Array | undefined
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockImplementation(
                async (_chain: string, bytes: Uint8Array) => {
                    handedOver = bytes
                    throw new Error('keystore refused')
                },
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
            ])

            expect(handedOver?.every(byte => byte === 0)).toBe(true)
            expect(summary.failed).toEqual([
                { address: '0xkey', reason: 'keystore refused' },
            ])
        })

        test("restores every chain of a key from the account's one secret, as one account", async () => {
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockImplementation(
                async () => {
                    storeAccounts(keyAccount())
                    return keyAccount()
                },
            )
            deps.actions.enableChain.mockImplementation(
                async (_id: string, chain: string) => {
                    const account = keyAccount()
                    const joined = {
                        ...account,
                        chains: {
                            ...account.chains,
                            [chain]: { address: '0xkey', keyPairId: 'raw' },
                        },
                    }
                    useAccountsStore.setState({ accounts: [joined] })
                    return joined
                },
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
                { ...standaloneKeyEntry(), chain: 'base' } as PulledAccount,
            ])

            expect(
                deps.actions.importAccountFromPrivateKey,
            ).toHaveBeenCalledOnce()
            expect(deps.actions.enableChain).toHaveBeenCalledExactlyOnceWith(
                'imp',
                'base',
                'created',
                { expectedAddress: '0xkey', replacesWatch: true },
            )
            expect(deps.heldAccounts()).toHaveLength(1)
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test("fails a later chain the store refuses for an address that isn't the key's", async () => {
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockImplementation(
                async () => {
                    storeAccounts(keyAccount())
                    return keyAccount()
                },
            )
            deps.actions.enableChain.mockRejectedValue(
                new Error('address mismatch'),
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
                { ...standaloneKeyEntry(), chain: 'base' } as PulledAccount,
            ])

            expect(deps.actions.enableChain).toHaveBeenCalledWith(
                'imp',
                'base',
                'created',
                { expectedAddress: '0xkey', replacesWatch: true },
            )
            expect(summary.failed).toEqual([
                { address: '0xkey', reason: 'address mismatch' },
            ])
        })

        test('fails an account that has no secret without calling the store', async () => {
            const deps = createDeps()

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(null),
            ])

            expect(
                deps.actions.importAccountFromPrivateKey,
            ).not.toHaveBeenCalled()
            expect(summary.failed).toHaveLength(1)
            expect(summary.imported).toBe(0)
        })

        test('fails an account the store refuses for deriving another address', async () => {
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockRejectedValue(
                new Error(
                    'Derived address 0xother does not match expected 0xkey',
                ),
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
            ])

            expect(summary.failed).toEqual([
                {
                    address: '0xkey',
                    reason: expect.stringContaining('does not match'),
                },
            ])
        })

        test('counts a DuplicateAccountError from the store as skipped', async () => {
            const deps = createDeps()
            deps.actions.importAccountFromPrivateKey.mockRejectedValue(
                new DuplicateAccountError('0xkey'),
            )

            const summary = await importCloudBackupAccounts(deps, [
                standaloneKeyEntry(),
            ])

            expect(summary).toMatchObject({
                imported: 0,
                skippedDuplicate: 1,
                failed: [],
            })
        })
    })

    describe('watch on another chain', () => {
        test('joins the other chain of a watch account to the account its first chain created', async () => {
            const deps = createDeps()

            const summary = await importCloudBackupAccounts(deps, [
                { ...watchAccount('WALGO'), group: 'WALGO' },
                { ...watchChainEntry('0xwatch'), group: 'WALGO' },
            ])

            expect(deps.heldAccounts()).toEqual([
                expect.objectContaining({
                    chains: {
                        algorand: { address: 'WALGO', ...CREATED },
                        ethereum: { address: '0xwatch', ...CREATED },
                    },
                }),
            ])
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('keeps a chain the account already holds at another address, importing the entry as its own account', async () => {
            const existing = {
                id: 'held',
                name: 'Held',
                address: 'WALGO',
                custody: { kind: 'watch' },
                chains: {
                    algorand: { address: 'WALGO' },
                    ethereum: { address: '0xold' },
                },
            } as unknown as WalletAccount
            const deps = createDeps({ accounts: [existing] })

            await importCloudBackupAccounts(deps, [
                { ...watchAccount('WALGO'), group: 'WALGO' },
                { ...watchChainEntry('0xwatch'), group: 'WALGO' },
            ])

            expect(deps.heldAccounts()).toEqual([
                existing,
                expect.objectContaining({
                    chains: { ethereum: { address: '0xwatch', ...CREATED } },
                }),
            ])
        })

        test('builds the account on its own chain', async () => {
            const deps = createDeps()

            const summary = await importCloudBackupAccounts(deps, [
                watchChainEntry('0xwatch'),
            ])

            expect(deps.heldAccounts()).toEqual([
                expect.objectContaining({
                    name: 'Eth watch',
                    custody: { kind: 'watch' },
                    chains: { ethereum: { address: '0xwatch', ...CREATED } },
                }),
            ])
            expect(summary).toMatchObject({ imported: 1, failed: [] })
        })

        test('validates the address against its own chain codec', async () => {
            const deps = createDeps()
            isValidAddressMock.mockImplementation(
                (address?: string) => address !== '0xbad',
            )

            const summary = await importCloudBackupAccounts(deps, [
                watchChainEntry('0xbad'),
            ])

            expect(summary.failed).toEqual([
                {
                    address: '0xbad',
                    reason: 'Invalid ethereum address: 0xbad',
                },
            ])
        })

        test('skips an address already held as a non-primary chain entry of another account', async () => {
            const deps = createDeps({
                accounts: [
                    {
                        id: 'held',
                        custody: { kind: 'watch' },
                        chains: {
                            algorand: { address: 'ALGO' },
                            ethereum: { address: '0xwatch' },
                        },
                    } as WalletAccount,
                ],
            })

            const summary = await importCloudBackupAccounts(deps, [
                watchChainEntry('0xwatch'),
            ])

            expect(summary).toMatchObject({
                imported: 0,
                skippedDuplicate: 1,
            })
            expect(deps.heldAccounts()).toHaveLength(1)
        })
    })
})

describe('importCloudBackupAccounts hardware on several chains', () => {
    test('restores a hardware account on two chains as one account with both entries', async () => {
        const deps = createDeps()

        const summary = await importCloudBackupAccounts(deps, [
            {
                ...hardwareEntry('LEDGER_ALGO', 'algorand'),
                group: 'LEDGER_ALGO',
            },
            { ...hardwareEntry('0xledger', 'ethereum'), group: 'LEDGER_ALGO' },
        ])

        expect(deps.heldAccounts()).toEqual([
            expect.objectContaining({
                custody: expect.objectContaining({ kind: 'hardware' }),
                chains: {
                    algorand: { address: 'LEDGER_ALGO', ...CREATED },
                    ethereum: { address: '0xledger', ...CREATED },
                },
            }),
        ])
        expect(summary).toMatchObject({ imported: 1, failed: [] })
    })

    test.each([
        ['after', ['ethereum', 'algorand']],
        ['before', ['algorand', 'ethereum']],
        ['around', ['ethereum', 'base', 'algorand']],
    ] as const)(
        "joins a record's entries to the account holding another of its addresses, listed %s it, keeping the backup's name",
        async (_order, chains) => {
            const existing: WalletAccount = {
                id: 'existing',
                custody: {
                    kind: 'hardware',
                    device: LEDGER_DEVICE,
                    accountIndex: 0,
                },
                chains: { algorand: { address: 'LEDGER_ALGO' } },
            }
            const deps = createDeps({ accounts: [existing] })
            registerCodec('base')
            const addressOn = {
                algorand: 'LEDGER_ALGO',
                ethereum: '0xledger',
                base: '0xledger',
            }

            const summary = await importCloudBackupAccounts(
                deps,
                chains.map(chain => ({
                    ...hardwareEntry(addressOn[chain], chain),
                    group: 'record',
                })),
            )

            expect(deps.heldAccounts()).toEqual([
                {
                    ...existing,
                    name: 'My Ledger',
                    chains: Object.fromEntries(
                        chains.map(chain => [
                            chain,
                            chain === 'algorand'
                                ? { address: 'LEDGER_ALGO' }
                                : { address: addressOn[chain], ...CREATED },
                        ]),
                    ),
                },
            ])
            expect(summary).toMatchObject({
                imported: 0,
                skippedDuplicate: 1,
                failed: [],
            })
        },
    )

    test('restores an entry sharing no address with the account at its device position as its own account', async () => {
        const existing: WalletAccount = {
            id: 'existing',
            name: 'Existing',
            custody: {
                kind: 'hardware',
                device: LEDGER_DEVICE,
                accountIndex: 0,
            },
            chains: { algorand: { address: 'LEDGER_ALGO' } },
        }
        const deps = createDeps({ accounts: [existing] })

        const summary = await importCloudBackupAccounts(deps, [
            hardwareEntry('0xledger', 'ethereum'),
        ])

        expect(deps.heldAccounts()).toEqual([
            existing,
            expect.objectContaining({
                custody: expect.objectContaining({
                    kind: 'hardware',
                    accountIndex: 0,
                }),
                chains: { ethereum: { address: '0xledger', ...CREATED } },
            }),
        ])
        expect(summary).toMatchObject({ imported: 1, failed: [] })
    })

    test('restores another seed at a held position as its own account', async () => {
        const deps = createDeps({
            accounts: [
                {
                    id: 'existing',
                    custody: {
                        kind: 'hardware',
                        device: LEDGER_DEVICE,
                        accountIndex: 0,
                    },
                    chains: { ethereum: { address: '0xother' } },
                },
            ],
        })

        await importCloudBackupAccounts(deps, [
            hardwareEntry('0xledger', 'ethereum'),
        ])

        expect(deps.heldAccounts()).toHaveLength(2)
        expect(deps.heldAccounts()[0].chains).toEqual({
            ethereum: { address: '0xother' },
        })
    })

    test('restores a USB entry as its own account, whose id names a model', async () => {
        const deps = createDeps({
            accounts: [
                {
                    id: 'existing',
                    custody: {
                        kind: 'hardware',
                        device: { ...LEDGER_DEVICE, transportType: 'usb' },
                        accountIndex: 0,
                    },
                    chains: { algorand: { address: 'LEDGER_ALGO' } },
                },
            ],
        })
        const entry = hardwareEntry('0xledger', 'ethereum')

        await importCloudBackupAccounts(deps, [
            {
                ...entry,
                addressPayload: {
                    ...entry.addressPayload,
                    transportType: 'usb',
                } as typeof entry.addressPayload,
            },
        ])

        expect(deps.heldAccounts()).toHaveLength(2)
    })

    test('keeps another account index of the device as its own account', async () => {
        const deps = createDeps({
            accounts: [
                {
                    id: 'existing',
                    custody: {
                        kind: 'hardware',
                        device: LEDGER_DEVICE,
                        accountIndex: 1,
                    },
                    chains: { algorand: { address: 'LEDGER_ALGO' } },
                },
            ],
        })

        await importCloudBackupAccounts(deps, [
            hardwareEntry('0xledger', 'ethereum'),
        ])

        expect(deps.heldAccounts()).toHaveLength(2)
    })
})
