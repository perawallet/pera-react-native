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

// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'
import { useCreateAccount } from '../useCreateAccount'
import { useAccountsStore } from '../../store'
import {
    markSeedProvisional,
    readProvisionalSeeds,
    SeedScheme,
} from '@perawallet/wallet-core-kms'
import {
    AccountsStorageUnavailableError,
    SingleKeyAccountsUnsupportedError,
} from '../../errors'
import { KeyNotFoundError } from '@perawallet/wallet-core-kms'
import type { MintedAccount } from '../../chain-adapter'
import {
    consumePendingAccountRollback,
    usePendingAccountCreationStore,
} from '../../store/pendingAccountCreation'
import {
    FAKE_CHAIN_ID,
    FAKE_EXPLICIT_SEED,
    FAKE_HD_SEED,
    FAKE_SINGLE_SEED,
    fakeAccountsChain,
    MAINNET_SCOPE,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { testAccount } from '../../__tests__/accountFactory'
import { addressOn, signingKeyOn } from '../../credentials'

const uuidSpies = vi.hoisted(() => ({ v7: vi.fn() }))

const withDefaultChainsMock = vi.hoisted(() =>
    vi.fn(async <A>(draft: A): Promise<A> => draft),
)

const storeTrust = vi.hoisted(() => ({ isTrusted: true }))

vi.mock('../../store', async importOriginal => ({
    ...(await importOriginal<typeof import('../../store')>()),
    withDefaultChains: withDefaultChainsMock,
    isAccountsStoreTrustedForDeletion: () => storeTrust.isTrusted,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({}))

const deriveAccount = () =>
    vi.mocked(fakeAccountsChain().derivation.deriveAccount)

const MAINNET_ED25519 = {
    scheme: TEST_SIGNING_SCHEMES.ed25519,
    networkId: 'mainnet',
}

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared')
    >('@perawallet/wallet-core-shared')
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...actual,
        generateOrderedUniqueId: uuidSpies.v7,
        registerStore: vi.fn(),
        createPersistStorage: createMockPersistStorage,
    }
})

const kmsMock = vi.hoisted(() => ({
    getKey: vi.fn(),
    getKeyOrThrow: vi.fn(),
    createHDWalletKey: vi.fn(),
    removeKeyAndChildren: vi.fn(),
    // The resolver the hook hands useKMS, which removeKeyTree consults
    // before its first delete.
    getPasskeyAnchorSeedIds: undefined as
        | undefined
        | ((keys: readonly unknown[]) => ReadonlySet<string>),
}))

vi.mock('@perawallet/wallet-core-kms', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-kms')
    >('@perawallet/wallet-core-kms')
    return {
        ...actual,
        useKMS: vi.fn((options?: { getPasskeyAnchorSeedIds: any }) => {
            kmsMock.getPasskeyAnchorSeedIds = options?.getPasskeyAnchorSeedIds
            return kmsMock
        }),
    }
})

const keystore = vi.hoisted(() => ({
    keys: [] as { id: string; metadata?: { parentKeyId: string } }[],
    remove: vi.fn(async (_id: string) => {}),
}))
const device = vi.hoisted(() => ({ platform: 'ios' }))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({ state: { keys: keystore.keys } }),
    getProvider: () => ({
        key: { store: { remove: keystore.remove } },
        deviceInfo: {
            getDevicePlatform: () => device.platform,
        },
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
    }),
}))

describe('useCreateAccount', () => {
    beforeEach(() => {
        useAccountsStore.setState({ accounts: [] })
        vi.clearAllMocks()
        keystore.keys = []
        uuidSpies.v7.mockReset()
        kmsMock.getKey.mockReset()
        kmsMock.getKeyOrThrow.mockReset()
        kmsMock.createHDWalletKey.mockReset()
        kmsMock.removeKeyAndChildren.mockReset()

        kmsMock.getKey.mockReturnValue(null)
        kmsMock.getKeyOrThrow.mockReturnValue(null)
        kmsMock.createHDWalletKey.mockResolvedValue({
            seedKey: {
                id: 'WALLET1',
                type: 'seed',
                algorithm: 'raw',
                extractable: true,
                metadata: { scheme: SeedScheme.Bip39 },
            },
        })
        kmsMock.removeKeyAndChildren.mockResolvedValue(undefined)
        storeTrust.isTrusted = true
    })

    describe('backing out of an account derived from a seed already held', () => {
        const FIRST_KEY = 'SEED-acc1-idx0-dt9'

        beforeEach(() => {
            keystore.keys = []
            keystore.remove.mockReset().mockImplementation(async id => {
                keystore.keys = keystore.keys.filter(key => key.id !== id)
            })
            kmsMock.getKey.mockReturnValue({ id: 'SEED' })
            const derive = deriveAccount().getMockImplementation()!
            deriveAccount().mockImplementation(async (...args) => {
                const derived = await derive(...args)
                keystore.keys = [...keystore.keys, { id: derived.keyPairId }]
                return derived
            })
            return () => deriveAccount().mockImplementation(derive)
        })

        const build = async () => {
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))
            return result.current.buildHdWalletAccount({
                walletId: 'SEED',
                account: 1,
                keyIndex: 0,
            })
        }

        test('removes the keys it derived and keeps the seed', async () => {
            await build()
            await consumePendingAccountRollback()

            expect(keystore.remove.mock.calls).toEqual([[FIRST_KEY]])
            expect(kmsMock.removeKeyAndChildren).not.toHaveBeenCalled()
        })

        test('keeps a key that was there before', async () => {
            keystore.keys = [{ id: FIRST_KEY }]

            await build()
            await consumePendingAccountRollback()

            expect(keystore.remove).not.toHaveBeenCalled()
        })

        test('keeps a key an account has been stored with since', async () => {
            const account = await build()
            useAccountsStore.setState({ accounts: [account] })
            await consumePendingAccountRollback()

            expect(keystore.remove).not.toHaveBeenCalled()
        })

        test('never removes the keys of the next draft of the same account', async () => {
            let finishRemoval = () => {}
            const remove = keystore.remove.getMockImplementation()!
            keystore.remove.mockImplementationOnce(async id => {
                await new Promise<void>(resolve => {
                    finishRemoval = resolve
                })
                await remove(id)
            })

            await build()
            void consumePendingAccountRollback()
            const next = build()
            await vi.waitFor(() => expect(keystore.remove).toHaveBeenCalled())
            finishRemoval()
            await next

            expect(keystore.keys).toEqual([{ id: FIRST_KEY }])
            await consumePendingAccountRollback()
            expect(keystore.keys).toEqual([])
        })

        test('refuses to store a draft whose keys another draft of its slot removed', async () => {
            const draft = await build()
            await build()
            await consumePendingAccountRollback()
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await expect(result.current.saveAccount(draft)).rejects.toThrow(
                KeyNotFoundError,
            )
            expect(useAccountsStore.getState().accounts).toEqual([])
        })

        test('never stores overlapping drafts of one slot without their keys', async () => {
            const [draft] = await Promise.all([build(), build()])
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await result.current.saveAccount(draft).catch(() => {})

            const stored = useAccountsStore.getState().accounts
            const held = keystore.keys.map(key => key.id)
            expect(
                stored.every(account =>
                    held.includes(signingKeyOn(account, FAKE_CHAIN_ID)!),
                ),
            ).toBe(true)
        })

        test('stores a draft whose keys are held', async () => {
            const draft = await build()
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await result.current.saveAccount(draft)

            expect(useAccountsStore.getState().accounts).toHaveLength(1)
        })

        test('replaces a draft still pending without removing the new keys', async () => {
            await build()
            await build()

            expect(keystore.keys).toEqual([{ id: FIRST_KEY }])
        })
    })

    describe('rollback on a write-blocked accounts store', () => {
        const removedIds: string[] = []

        beforeEach(() => {
            removedIds.length = 0
            storeTrust.isTrusted = false
            useAccountsStore.setState({
                addAccounts: () => {
                    throw new AccountsStorageUnavailableError()
                },
                writeAccountOverWatch: () => {
                    throw new AccountsStorageUnavailableError()
                },
            })
            // Mirrors removeKeyTree: a refusing resolver aborts before any delete.
            kmsMock.removeKeyAndChildren.mockImplementation(
                async (id: string) => {
                    kmsMock.getPasskeyAnchorSeedIds?.([])
                    removedIds.push(id)
                },
            )
        })

        afterEach(() => {
            useAccountsStore.setState(useAccountsStore.getInitialState())
        })

        test('removes the new HD seed when saving the account throws', async () => {
            uuidSpies.v7
                .mockImplementationOnce(() => 'WALLET1')
                .mockImplementationOnce(() => 'ACC1')
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await expect(
                    result.current.createHdWalletAccount({
                        account: 0,
                        keyIndex: 0,
                    }),
                ).rejects.toBeInstanceOf(AccountsStorageUnavailableError)
                await consumePendingAccountRollback()
            })

            expect(removedIds).toEqual(['WALLET1'])
        })

        test('removes the new HD seed when building the account fails', async () => {
            uuidSpies.v7.mockImplementationOnce(() => 'WALLET1')
            deriveAccount().mockRejectedValueOnce(new Error('derive boom'))
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await expect(
                    result.current.createHdWalletAccount({
                        account: 0,
                        keyIndex: 0,
                    }),
                ).rejects.toThrow('derive boom')
            })

            expect(removedIds).toEqual(['WALLET1'])
        })

        test('removes a new single-key seed when saving the account throws', async () => {
            vi.mocked(
                fakeAccountsChain().adapter.singleKeyAccounts!.create,
            ).mockResolvedValue({
                account: testAccount('local', 'ADDR1', { id: 'ACC1' }),
                seedKeyId: 'SEED1',
                isNewSeed: true,
            })
            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await expect(
                    result.current.createSingleKeyAccount({
                        seed: FAKE_SINGLE_SEED,
                    }),
                ).rejects.toBeInstanceOf(AccountsStorageUnavailableError)
                await consumePendingAccountRollback()
            })

            expect(removedIds).toEqual(['SEED1'])
        })
    })

    test('creates new HD wallet account when no existing key', async () => {
        uuidSpies.v7
            .mockImplementationOnce(() => 'WALLET1')
            .mockImplementationOnce(() => 'ACC1')

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        let created: any
        await act(async () => {
            created = await result.current.createHdWalletAccount({
                account: 0,
                keyIndex: 0,
            })
        })

        expect(kmsMock.createHDWalletKey).toHaveBeenCalledWith({
            id: 'WALLET1',
        })
        expect(deriveAccount()).toHaveBeenCalledWith(
            expect.anything(),
            'WALLET1',
            0,
            0,
            MAINNET_ED25519,
        )
        expect(created.id).toBe('ACC1')
        expect(addressOn(created, MAINNET_SCOPE)).toBeTruthy()
        expect(created.custody).toEqual({
            kind: 'local',
            seed: FAKE_HD_SEED,
            hd: { account: 0, keyIndex: 0 },
        })
        // The key is the deterministic derived child id; the seed parent
        // is reachable via metadata.parentKeyId on the child.
        expect(signingKeyOn(created, FAKE_CHAIN_ID)).toBe(
            'WALLET1-acc0-idx0-dt9',
        )
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
    })

    // The discarded mnemonic's passkey main key must go with it — it is a
    // grandchild of this root (via the entropy child), and `removeKeyAndChildren`
    // is the only thing that reaches it.
    test('rolls the whole new wallet root back when building the account fails', async () => {
        uuidSpies.v7.mockImplementationOnce(() => 'WALLET1')
        deriveAccount().mockRejectedValueOnce(new Error('derive boom'))

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        await act(async () => {
            await expect(
                result.current.createHdWalletAccount({
                    account: 0,
                    keyIndex: 0,
                }),
            ).rejects.toThrow('derive boom')
        })

        expect(kmsMock.removeKeyAndChildren).toHaveBeenCalledWith('WALLET1')
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
    })

    test('creates a sibling HD account on an existing wallet root', async () => {
        kmsMock.getKey.mockReturnValueOnce({
            id: 'EXISTING_WALLET',
            type: 'seed',
            algorithm: 'raw',
            extractable: true,
            metadata: { scheme: SeedScheme.Bip39 },
        })

        uuidSpies.v7.mockImplementationOnce(() => 'ACC1')

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        let created: any
        await act(async () => {
            created = await result.current.createHdWalletAccount({
                walletId: 'EXISTING_WALLET',
                account: 1,
                keyIndex: 0,
            })
        })

        expect(kmsMock.createHDWalletKey).not.toHaveBeenCalled()
        expect(created.custody).toEqual({
            kind: 'local',
            seed: FAKE_HD_SEED,
            hd: { account: 1, keyIndex: 0 },
        })
        expect(created.chains).toEqual({
            [FAKE_CHAIN_ID]: {
                address: addressOn(created, MAINNET_SCOPE),
                keyPairId: 'EXISTING_WALLET-acc1-idx0-dt9',
                enabledAt: expect.any(Number),
                enabledBy: 'created',
            },
        })
    })

    test('throws error when key derivation fails', async () => {
        kmsMock.getKey.mockReturnValueOnce({
            id: 'WALLET1',
            type: 'seed',
            algorithm: 'raw',
            extractable: true,
            metadata: { scheme: SeedScheme.Bip39 },
        })
        deriveAccount().mockRejectedValueOnce(new Error('Derivation failed'))

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        await act(async () => {
            await expect(
                result.current.createHdWalletAccount({
                    walletId: 'WALLET1',
                    account: 0,
                    keyIndex: 0,
                }),
            ).rejects.toThrow('Derivation failed')
        })
    })

    test('throws error when createHDWalletKey fails', async () => {
        kmsMock.createHDWalletKey.mockRejectedValueOnce(
            new Error('Failed to generate master key'),
        )

        uuidSpies.v7.mockImplementationOnce(() => 'WALLET1')

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        await act(async () => {
            await expect(
                result.current.createHdWalletAccount({
                    account: 0,
                    keyIndex: 0,
                }),
            ).rejects.toThrow('Failed to generate master key')
        })
    })

    test('gives a new HD account its default chains before handing it out', async () => {
        uuidSpies.v7
            .mockImplementationOnce(() => 'WALLET1')
            .mockImplementationOnce(() => 'ACC1')
        withDefaultChainsMock.mockImplementationOnce(async draft => ({
            ...draft,
            chains: {
                ...draft.chains,
                second: { address: 'SECOND', keyPairId: 'second-key' },
            },
        }))

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        let built: any
        await act(async () => {
            built = await result.current.buildHdWalletAccount({
                account: 0,
                keyIndex: 0,
            })
        })

        expect(withDefaultChainsMock).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ACC1' }),
        )
        expect(Object.keys(built.chains)).toEqual([FAKE_CHAIN_ID, 'second'])
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
    })

    test('gives an account created for a known seed its default chains before saving it', async () => {
        uuidSpies.v7.mockImplementationOnce(() => 'ACC1')
        withDefaultChainsMock.mockImplementationOnce(async draft => ({
            ...draft,
            chains: {
                ...draft.chains,
                second: { address: 'SECOND', keyPairId: 'second-key' },
            },
        }))

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        await act(async () => {
            await result.current.createHdWalletAccountForSeed({
                seedKeyId: 'IMPORTED_SEED',
                account: 0,
                keyIndex: 0,
            })
        })

        expect(withDefaultChainsMock).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ACC1' }),
        )
        const [saved] = useAccountsStore.getState().accounts
        expect(Object.keys(saved.chains)).toEqual([FAKE_CHAIN_ID, 'second'])
    })

    test('createHdWalletAccountForSeed derives directly from seedKeyId without consulting getKey or createHDWalletKey (regression: stale useMemo)', async () => {
        // The HD migration imports the seed in the same async tick, so
        // `getKey()` (bound to a stale `useKeystoreKeys` snapshot via
        // useMemo) would miss it and the regular `createHdWalletAccount`
        // path would mint a fresh random seed. The for-seed variant goes
        // straight to the chain's key derivation, which reads the live store.
        uuidSpies.v7.mockImplementationOnce(() => 'ACC1')

        const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

        let created: any
        await act(async () => {
            created = await result.current.createHdWalletAccountForSeed({
                seedKeyId: 'IMPORTED_SEED',
                account: 0,
                keyIndex: 0,
            })
        })

        expect(kmsMock.getKey).not.toHaveBeenCalled()
        expect(kmsMock.createHDWalletKey).not.toHaveBeenCalled()
        expect(deriveAccount()).toHaveBeenCalledWith(
            expect.anything(),
            'IMPORTED_SEED',
            0,
            0,
            MAINNET_ED25519,
        )
        expect(created.custody).toMatchObject({ seed: FAKE_HD_SEED })
        expect(signingKeyOn(created, FAKE_CHAIN_ID)).toBe(
            'IMPORTED_SEED-acc0-idx0-dt9',
        )
    })

    describe('single-key accounts', () => {
        const mintedAccount = (isNewSeed: boolean): MintedAccount => ({
            account: testAccount('local', 'ADDR1', { id: 'ACC1' }),
            seedKeyId: 'SEED1',
            isNewSeed,
        })
        const createOp = () =>
            vi.mocked(fakeAccountsChain().adapter.singleKeyAccounts!.create)

        test('returns the adapter account, passing the seed, id and scope', async () => {
            createOp().mockResolvedValue(mintedAccount(false))

            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            let account: any
            await act(async () => {
                account = await result.current.buildSingleKeyAccount({
                    seed: FAKE_SINGLE_SEED,
                    id: 'SEED1',
                })
            })

            expect(account).toEqual(mintedAccount(false).account)
            expect(createOp()).toHaveBeenCalledWith(
                { seed: FAKE_SINGLE_SEED, id: 'SEED1' },
                MAINNET_SCOPE,
            )
            expect(useAccountsStore.getState().accounts).toHaveLength(0)
        })

        test('registers a rollback for a newly created seed only', async () => {
            createOp()
                .mockResolvedValueOnce(mintedAccount(true))
                .mockResolvedValueOnce(mintedAccount(false))

            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await result.current.buildSingleKeyAccount({
                    seed: FAKE_EXPLICIT_SEED,
                })
            })
            expect(
                usePendingAccountCreationStore.getState().pendingRollback,
            ).not.toBeNull()
            await consumePendingAccountRollback()
            expect(kmsMock.removeKeyAndChildren).toHaveBeenCalledWith('SEED1')

            await act(async () => {
                await result.current.buildSingleKeyAccount({
                    seed: FAKE_EXPLICIT_SEED,
                })
            })
            expect(
                usePendingAccountCreationStore.getState().pendingRollback,
            ).toBeNull()
        })

        test('create variants persist the account and clear the pending rollback', async () => {
            createOp().mockResolvedValue(mintedAccount(true))

            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await result.current.createSingleKeyAccount({
                    seed: FAKE_SINGLE_SEED,
                })
            })

            expect(useAccountsStore.getState().accounts).toEqual([
                mintedAccount(true).account,
            ])
            expect(
                usePendingAccountCreationStore.getState().pendingRollback,
            ).toBeNull()
        })

        test('propagates adapter failures and stores nothing', async () => {
            createOp().mockRejectedValue(new Error('keystore unavailable'))

            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await expect(
                    result.current.createSingleKeyAccount({
                        seed: FAKE_EXPLICIT_SEED,
                    }),
                ).rejects.toThrow('keystore unavailable')
            })
            expect(useAccountsStore.getState().accounts).toHaveLength(0)
        })

        test('fails closed on a chain without single-key accounts', async () => {
            registerFakeAccountsChain({ singleKeyAccounts: undefined })

            const { result } = renderHook(() => useCreateAccount(MAINNET_SCOPE))

            await act(async () => {
                await expect(
                    result.current.createSingleKeyAccount({
                        seed: FAKE_EXPLICIT_SEED,
                    }),
                ).rejects.toBeInstanceOf(SingleKeyAccountsUnsupportedError)
            })
            expect(useAccountsStore.getState().accounts).toHaveLength(0)
        })
    })

    describe("marking a new wallet's seed until its account is saved", () => {
        const HD_CHILD = 'WALLET1-acc0-idx0-dt9'
        let marksAtWrite: string[][] = []
        const derive = () => deriveAccount().getMockImplementation()!
        let originalDerive: ReturnType<typeof derive>

        const removeTree = async (seedId: string) => {
            keystore.keys = keystore.keys.filter(
                key =>
                    key.id !== seedId && key.metadata?.parentKeyId !== seedId,
            )
        }
        const addSeed = (seedId: string) => {
            keystore.keys = [...keystore.keys, { id: seedId }]
        }
        const singleKeyCreate = () =>
            vi.mocked(fakeAccountsChain().adapter.singleKeyAccounts!.create)
        const mintSingleKey = () =>
            singleKeyCreate().mockImplementation(async ({ id }) => {
                const seedKeyId = id ?? 'CHAIN-NAMED'
                addSeed(seedKeyId)
                keystore.keys = [
                    ...keystore.keys,
                    {
                        id: `${seedKeyId}-ed25519`,
                        metadata: { parentKeyId: seedKeyId },
                    },
                ]
                return {
                    account: {
                        ...testAccount('local', `ADDR-${seedKeyId}`, {
                            id: `ACC-${seedKeyId}`,
                        }),
                        chains: {
                            [FAKE_CHAIN_ID]: {
                                address: `ADDR-${seedKeyId}`,
                                keyPairId: `${seedKeyId}-ed25519`,
                            },
                        },
                    },
                    seedKeyId,
                    isNewSeed: true,
                }
            })
        const hook = () =>
            renderHook(() => useCreateAccount(MAINNET_SCOPE)).result.current

        beforeEach(() => {
            // A draft left by another test would remove the same ids.
            usePendingAccountCreationStore.getState().resetState()
            device.platform = 'ios'
            let next = 0
            uuidSpies.v7.mockImplementation(() =>
                next++ === 0 ? 'WALLET1' : `ID${next}`,
            )
            marksAtWrite = []
            const { addAccounts, writeAccountOverWatch } =
                useAccountsStore.getInitialState()
            useAccountsStore.setState({
                addAccounts: accounts => {
                    marksAtWrite.push(readProvisionalSeeds())
                    addAccounts(accounts)
                },
                writeAccountOverWatch: account => {
                    marksAtWrite.push(readProvisionalSeeds())
                    return writeAccountOverWatch(account)
                },
            })
            kmsMock.createHDWalletKey.mockImplementation(async ({ id }) => {
                expect(readProvisionalSeeds()).toContain(id)
                addSeed(id)
                return { seedKey: { id } }
            })
            kmsMock.removeKeyAndChildren.mockImplementation(removeTree)
            originalDerive = derive()
            deriveAccount().mockImplementation(async (...args) => {
                const derived = await originalDerive(...args)
                keystore.keys = [
                    ...keystore.keys,
                    {
                        id: derived.keyPairId,
                        metadata: { parentKeyId: args[1] },
                    },
                ]
                return derived
            })
        })

        afterEach(() => {
            deriveAccount().mockImplementation(originalDerive)
            useAccountsStore.setState(useAccountsStore.getInitialState())
        })

        const buildNewHd = () =>
            hook().buildHdWalletAccount({ account: 0, keyIndex: 0 })

        test('marks a new HD seed before saving it', async () => {
            await buildNewHd()

            expect(readProvisionalSeeds()).toEqual(['WALLET1'])
            expect(keystore.keys.map(key => key.id)).toContain(HD_CHILD)
        })

        test('never marks a wallet it was given, even one whose seed is gone', async () => {
            kmsMock.createHDWalletKey.mockImplementation(async ({ id }) => {
                expect(readProvisionalSeeds()).toEqual([])
                addSeed(id)
                return { seedKey: { id } }
            })

            await hook().buildHdWalletAccount({
                walletId: 'WALLET1',
                account: 1,
                keyIndex: 0,
            })

            expect(kmsMock.createHDWalletKey).toHaveBeenCalled()
            expect(readProvisionalSeeds()).toEqual([])
        })

        test('marks a new single-key seed under the id it hands the chain', async () => {
            mintSingleKey()
            const create = singleKeyCreate().getMockImplementation()!
            singleKeyCreate().mockImplementation(async (request, scope) => {
                expect(readProvisionalSeeds()).toEqual([request.id])
                return create(request, scope)
            })

            await hook().buildSingleKeyAccount({ seed: FAKE_SINGLE_SEED })

            expect(readProvisionalSeeds()).toEqual(['WALLET1'])
        })

        test('marks no new seed on the extension, which never sweeps them', async () => {
            device.platform = 'web'
            mintSingleKey()
            kmsMock.createHDWalletKey.mockImplementation(async ({ id }) => {
                addSeed(id)
                return { seedKey: { id } }
            })

            await buildNewHd()
            await hook().buildSingleKeyAccount({ seed: FAKE_SINGLE_SEED })

            expect(readProvisionalSeeds()).toEqual([])
            expect(singleKeyCreate()).toHaveBeenLastCalledWith(
                { seed: FAKE_SINGLE_SEED, id: undefined },
                MAINNET_SCOPE,
            )
        })

        test('never marks a single-key id the caller passed', async () => {
            mintSingleKey()

            await hook().buildSingleKeyAccount({
                seed: FAKE_SINGLE_SEED,
                id: 'CALLERS',
            })

            expect(readProvisionalSeeds()).toEqual([])
        })

        test.each(['saveAccount', 'saveAccountOverWatch'] as const)(
            '%s clears the mark before it writes the account',
            async save => {
                const draft = await buildNewHd()

                await hook()[save](draft)

                expect(marksAtWrite).toEqual([[]])
                expect(useAccountsStore.getState().accounts).toHaveLength(1)
            },
        )

        test("leaves another draft's mark when one is saved", async () => {
            await markSeedProvisional('OTHER')
            addSeed('OTHER')
            const draft = await buildNewHd()

            await hook().saveAccount(draft)

            expect(readProvisionalSeeds()).toEqual(['OTHER'])
        })

        test('does not mark again when writing the account throws', async () => {
            useAccountsStore.setState({
                addAccounts: () => {
                    throw new AccountsStorageUnavailableError()
                },
            })
            const draft = await buildNewHd()

            await expect(hook().saveAccount(draft)).rejects.toThrow(
                AccountsStorageUnavailableError,
            )

            expect(readProvisionalSeeds()).toEqual([])
        })

        test.each([
            ['HD', buildNewHd],
            [
                'single-key',
                () => {
                    mintSingleKey()
                    return hook().buildSingleKeyAccount({
                        seed: FAKE_SINGLE_SEED,
                    })
                },
            ],
        ])(
            'clears the mark once an abandoned %s draft is removed',
            async (_label, build) => {
                await build()

                await consumePendingAccountRollback()

                expect(keystore.keys).toEqual([])
                expect(readProvisionalSeeds()).toEqual([])
            },
        )

        test('keeps the mark when removing an abandoned draft fails', async () => {
            await buildNewHd()
            kmsMock.removeKeyAndChildren.mockRejectedValue(new Error('busy'))

            await consumePendingAccountRollback()

            expect(readProvisionalSeeds()).toEqual(['WALLET1'])
        })

        test.each([
            { isRemovalFailing: false, marks: [] },
            { isRemovalFailing: true, marks: ['WALLET1'] },
        ])(
            'leaves marks $marks after a failed build (removal failing: $isRemovalFailing)',
            async ({ isRemovalFailing, marks }) => {
                deriveAccount().mockRejectedValue(new Error('derive boom'))
                if (isRemovalFailing) {
                    kmsMock.removeKeyAndChildren.mockRejectedValue(
                        new Error('busy'),
                    )
                }

                await expect(buildNewHd()).rejects.toThrow('derive boom')

                expect(readProvisionalSeeds()).toEqual(marks)
            },
        )

        test.each([
            ['HD', () => buildNewHd()],
            [
                'single-key',
                () => hook().buildSingleKeyAccount({ seed: FAKE_SINGLE_SEED }),
            ],
        ])(
            'clears the mark when the %s seed is never saved',
            async (_label, build) => {
                kmsMock.createHDWalletKey.mockRejectedValue(new Error('no key'))
                singleKeyCreate().mockRejectedValue(new Error('no key'))

                await expect(build()).rejects.toThrow('no key')

                expect(readProvisionalSeeds()).toEqual([])
            },
        )
    })
})
