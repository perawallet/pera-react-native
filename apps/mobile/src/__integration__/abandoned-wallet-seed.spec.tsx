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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    act,
    cleanup,
    fireEvent,
    screen,
    waitFor,
} from '@testing-library/react'
import { renderHook } from '@test-utils/render'
import {
    consumePendingAccountRollback,
    reconcileAccountsAndKeys,
    rehydrateAccountsStore,
    useAccountRecoveryStore,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    useCreateAccount,
    useHDImportSessionStore,
    usePendingAccountCreationStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    entropyChildIdOf,
    readProvisionalSeeds,
    SeedScheme,
} from '@perawallet/wallet-core-kms'
import {
    getStoreRegistry,
    PROVISIONAL_SEEDS_STORAGE_KEY,
    quarantineKeyFor,
} from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import {
    resetTestKeystore,
    restoreTestKeystore,
    snapshotTestKeystore,
    type TestKeystoreSnapshot,
} from '@test-utils/algorand-keystore-test'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { NameAccountScreen } from '@modules/onboarding/screens/NameAccountScreen/NameAccountScreen'
import { OnboardingScreen } from '@modules/onboarding/screens/OnboardingScreen/OnboardingScreen'

// Each flow is run once while "the disk" is photographed after every write.
// Relaunching from a photo is what a process killed at that instant boots on.

const ACCOUNTS_KEY = 'accounts-store'
const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

type Disk = {
    kv: [key: string, value: string][]
    keystore: TestKeystoreSnapshot
}

const storage = () => getProvider().keyValueStorage

const photograph = (): Disk => ({
    kv: storage()
        .getAllKeys()
        .map(key => [key, storage().getItem(key) as string]),
    keystore: snapshotTestKeystore(),
})

const record = async <T,>(
    run: () => Promise<T>,
): Promise<{ result: T; photos: Disk[] }> => {
    const photos: Disk[] = []
    const take = () => void photos.push(photograph())
    const target = storage() as unknown as Record<
        string,
        (...args: unknown[]) => void
    >
    const spies = ['setItem', 'setJSON', 'removeItem'].map(method => {
        const write = target[method].bind(target)
        return vi.spyOn(target, method).mockImplementation((...args) => {
            write(...args)
            take()
        })
    })
    const subscription = getKeystoreStore().subscribe(take)
    try {
        const result = await run()
        return { result, photos }
    } finally {
        subscription.unsubscribe()
        spies.forEach(spy => spy.mockRestore())
    }
}

const resetMemory = () => {
    usePendingAccountCreationStore.getState().resetState()
    useHDImportSessionStore.getState().resetState()
    useAccountRecoveryStore.getState().resetState()
    useAccountRemovalTombstoneStore.getState().resetState()
    useAccountsStore.getState().resetState()
    getStoreRegistry()
        .find(store => store.name === PROVISIONAL_SEEDS_STORAGE_KEY)!
        .resetState()
}

const wipeKeyValues = () => {
    for (const key of storage().getAllKeys()) storage().removeItem(key)
}

const relaunch = async (disk: Disk) => {
    // Memory first: resetting a persisted store writes it.
    resetMemory()
    wipeKeyValues()
    for (const [key, value] of disk.kv) storage().setItem(key, value)
    restoreTestKeystore(disk.keystore)
    await rehydrateAccountsStore()
    await useAccountRemovalTombstoneStore.persist.rehydrate()
    await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })
}

const valueOn = (disk: Disk, key: string): string | undefined =>
    disk.kv.find(([name]) => name === key)?.[1]

const marksOn = (disk: Disk): string[] =>
    JSON.parse(valueOn(disk, PROVISIONAL_SEEDS_STORAGE_KEY) ?? '[]')

const accountsOn = (disk: Disk): WalletAccount[] =>
    JSON.parse(valueOn(disk, ACCOUNTS_KEY) ?? '{"state":{"accounts":[]}}').state
        .accounts

const keyIdsOn = (disk: Disk): string[] =>
    disk.keystore.keys.map(({ id }) => id)

const heldKeyIds = (): string[] =>
    getKeystoreStore()
        .state.keys.map(({ id }) => id)
        .sort()

const signingKeyIds = (account: WalletAccount): string[] =>
    Object.values(account.chains).flatMap(entry => entry?.keyPairId ?? [])

const parentOf = (keyId: string): string | undefined =>
    getKeystoreStore().state.keys.find(({ id }) => id === keyId)?.metadata
        ?.parentKeyId as string | undefined

/** Every key the account signs with, its parents and, for HD, the entropy. */
const expectAccountToSign = (account: WalletAccount) => {
    const keys = getKeystoreStore().state.keys
    const held = keys.map(({ id }) => id)
    expect(signingKeyIds(account).length).toBeGreaterThan(0)
    for (const keyId of signingKeyIds(account)) {
        expect(held).toContain(keyId)
        const seedId = parentOf(keyId)!
        expect(held).toContain(seedId)
        if (
            account.custody.kind === 'local' &&
            account.custody.seed === 'bip39'
        ) {
            expect(entropyChildIdOf(seedId, keys)).toBeDefined()
        }
    }
}

// The test driver reports the extension, where nothing is marked or swept.
const usePlatform = (platform: 'ios' | 'web') =>
    vi
        .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
        .mockReturnValue(platform)

// Rendered before each test: a hook rendered inside `act` has no result yet.
let creator: { current: ReturnType<typeof useCreateAccount> }
const createHook = () => creator.current

const buildHd = () =>
    createHook().buildHdWalletAccount({ account: 0, keyIndex: 0 })

const KINDS = [
    ['HD', buildHd],
    ['25-word', () => createHook().buildSingleKeyAccount({ seed: null })],
    [
        'quantum',
        () => createHook().buildSingleKeyAccount({ seed: SeedScheme.Quantum }),
    ],
] as const

const inAct = async <T,>(run: () => Promise<T>): Promise<T> => {
    let result!: T
    await act(async () => {
        result = await run()
    })
    return result
}

describe('Flow: a new wallet the app dies before saving', () => {
    let first: WalletAccount
    let firstKeyIds: string[]

    beforeEach(async () => {
        resetTestKeystore()
        wipeKeyValues()
        resetMemory()
        usePlatform('ios')
        await rehydrateAccountsStore()
        await useAccountRemovalTombstoneStore.persist.rehydrate()
        creator = renderHook(() => useCreateAccount(SCOPE)).result
        first = await inAct(() =>
            createHook().createHdWalletAccount({ account: 0, keyIndex: 0 }),
        )
        firstKeyIds = heldKeyIds()
    })

    afterEach(() => {
        cleanup()
        vi.restoreAllMocks()
    })

    const expectOnlyTheFirstWallet = () => {
        expect(heldKeyIds()).toEqual(firstKeyIds)
        expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual([
            first.id,
        ])
        expect(useAccountRecoveryStore.getState().foundAccounts).toEqual([])
        expect(readProvisionalSeeds()).toEqual([])
        expectAccountToSign(first)
    }

    it.each(KINDS)(
        'Given a %s wallet waiting to be named, when the app dies at any write, then the next launch holds nothing of it',
        async (_kind, build) => {
            const { result: draft, photos } = await record(() => inAct(build))
            const newKeyIds = signingKeyIds(draft)

            const seeded = photos.filter(photo =>
                marksOn(photo).some(id => keyIdsOn(photo).includes(id)),
            )
            // Marked before anything of the seed is saved.
            expect(marksOn(photos[0])).toHaveLength(1)
            expect(keyIdsOn(photos[0]).sort()).toEqual(firstKeyIds)
            expect(seeded.length).toBeGreaterThan(1)
            expect(
                newKeyIds.every(id => keyIdsOn(photos.at(-1)!).includes(id)),
            ).toBe(true)
            expect(photos.flatMap(accountsOn).map(a => a.id)).not.toContain(
                draft.id,
            )

            for (const photo of photos) {
                await relaunch(photo)

                expectOnlyTheFirstWallet()
            }
        },
    )

    it.each(KINDS)(
        'Given a %s wallet being created and named, when the app dies at any write, then every saved account keeps its keys',
        async (_kind, build) => {
            const { result: draft, photos } = await record(async () => {
                const built = await inAct(build)
                await inAct(() => createHook().saveAccount(built))
                return built
            })
            const isSaved = (photo: Disk) =>
                accountsOn(photo).some(({ id }) => id === draft.id)

            expect(
                photos.some(
                    photo => marksOn(photo).length > 0 && !isSaved(photo),
                ),
            ).toBe(true)
            expect(photos.filter(isSaved).length).toBeGreaterThan(0)
            // A mark beside its saved account would leave the seed to the
            // sweep's judgement.
            for (const photo of photos) {
                const blob = valueOn(photo, ACCOUNTS_KEY) ?? ''
                expect(marksOn(photo).filter(id => blob.includes(id))).toEqual(
                    [],
                )
            }

            for (const photo of photos) {
                await relaunch(photo)

                accountsOn(photo).forEach(expectAccountToSign)
                expectAccountToSign(first)
            }
            await relaunch(photos.at(-1)!)
            const stored = useAccountsStore.getState().accounts
            expect(stored.map(({ id }) => id)).toEqual([first.id, draft.id])
            stored.forEach(expectAccountToSign)
            expect(readProvisionalSeeds()).toEqual([])
        },
    )

    it.each(KINDS)(
        'Given the user backs out of naming a %s wallet, when the app dies at any write, then the next launch holds nothing of it',
        async (_kind, build) => {
            const { photos } = await record(async () => {
                await inAct(build)
                await inAct(consumePendingAccountRollback)
            })

            expect(marksOn(photos.at(-1)!)).toEqual([])
            for (const photo of photos) {
                await relaunch(photo)

                expectOnlyTheFirstWallet()
            }
        },
    )

    it('Given the user taps "Create wallet" and the app dies on the naming screen, when it opens again, then nothing of the new wallet is left', async () => {
        const { photos } = await record(async () => {
            renderWithNavigation(OnboardingScreen, 'Onboarding', {
                additionalScreens: [
                    { name: 'NameAccount', component: NameAccountScreen },
                ],
            })
            fireEvent.click(
                screen.getByTestId('onboarding_create_wallet_button'),
            )
            await waitFor(
                () => screen.getByTestId('name_account_finish_button'),
                { timeout: 10_000 },
            )
        })
        const atDeath = photos.at(-1)!
        expect(marksOn(atDeath)).toHaveLength(1)
        expect(keyIdsOn(atDeath)).toContain(marksOn(atDeath)[0])
        // A dead process runs no unmount rollback.
        usePendingAccountCreationStore.getState().resetState()
        cleanup()

        await relaunch(atDeath)

        expectOnlyTheFirstWallet()
    })

    it('Given an account added to a wallet already held, then its seed is never marked', async () => {
        const seedId = parentOf(signingKeyIds(first)[0])!

        const { photos } = await record(() =>
            inAct(() =>
                createHook().buildHdWalletAccount({
                    walletId: seedId,
                    account: 1,
                    keyIndex: 0,
                }),
            ),
        )

        expect(photos.length).toBeGreaterThan(0)
        expect(photos.flatMap(marksOn)).toEqual([])
        for (const photo of photos) {
            await relaunch(photo)

            expect(heldKeyIds()).toEqual(expect.arrayContaining(firstKeyIds))
        }
    })

    describe('on the extension, whose storage writes can be lost', () => {
        it.each(KINDS)(
            'marks no seed for a new %s wallet',
            async (_k, build) => {
                usePlatform('web')

                const { photos } = await record(() => inAct(build))

                expect(photos.flatMap(marksOn)).toEqual([])
            },
        )

        it('removes no marked seed at launch', async () => {
            await inAct(buildHd)
            const disk = photograph()
            usePlatform('web')

            await relaunch(disk)

            expect(marksOn(disk)).toHaveLength(1)
            expect(heldKeyIds()).toEqual(keyIdsOn(disk).sort())
            expect(readProvisionalSeeds()).toEqual(marksOn(disk))
        })
    })

    describe('a mark that should not be trusted', () => {
        /** The disk after a save, with the saved seed still marked. */
        const savedButMarked = async (
            build: () => Promise<WalletAccount>,
        ): Promise<{ disk: Disk; account: WalletAccount; seedId: string }> => {
            const account = await inAct(build)
            const [seedId] = readProvisionalSeeds()
            await inAct(() => createHook().saveAccount(account))
            const disk = photograph()
            disk.kv.push([
                PROVISIONAL_SEEDS_STORAGE_KEY,
                JSON.stringify([seedId]),
            ])
            return { disk, account, seedId }
        }

        const withoutKeys = (disk: Disk, keyIds: string[]): Disk => {
            const isKept = ({ id }: { id: string }) => !keyIds.includes(id)
            return {
                kv: disk.kv,
                keystore: {
                    data: disk.keystore.data.filter(isKept),
                    keys: disk.keystore.keys.filter(isKept),
                },
            }
        }

        it.each(KINDS)(
            'keeps the seed of a saved %s account and unmarks it',
            async (_kind, build) => {
                const { disk, account } = await savedButMarked(build)

                await relaunch(disk)

                expect(heldKeyIds()).toEqual(keyIdsOn(disk).sort())
                expectAccountToSign(account)
                expect(readProvisionalSeeds()).toEqual([])
            },
        )

        it.each(KINDS)(
            'keeps the seed of a saved %s account whose signing key record is gone',
            async (_kind, build) => {
                const { disk, account, seedId } = await savedButMarked(build)
                const broken = withoutKeys(disk, signingKeyIds(account))

                await relaunch(broken)

                expect(heldKeyIds()).toEqual(keyIdsOn(broken).sort())
                expect(heldKeyIds()).toContain(seedId)
            },
        )

        it('deletes nothing while the stored accounts are quarantined', async () => {
            const { disk, seedId } = await savedButMarked(buildHd)
            const blob = valueOn(disk, ACCOUNTS_KEY)!
            const quarantined: Disk = {
                keystore: disk.keystore,
                kv: [
                    ...disk.kv.filter(([key]) => key !== ACCOUNTS_KEY),
                    [
                        quarantineKeyFor(ACCOUNTS_KEY),
                        JSON.stringify([
                            {
                                reason: 'migrate-failed',
                                storedVersion: 7,
                                codeVersion: 7,
                                quarantinedAt: 1,
                                raw: blob,
                            },
                        ]),
                    ],
                ],
            }

            await relaunch(quarantined)

            expect(useAccountsStore.getState().accounts).toEqual([])
            expect(heldKeyIds()).toEqual(keyIdsOn(disk).sort())
            expect(readProvisionalSeeds()).toEqual([seedId])
        })
    })

    describe('records under the entropy of an unsaved seed', () => {
        const draftWithPasskeyRecords = async (
            records: { id: string; type: string; parentKeyId: string }[],
        ) => {
            await inAct(buildHd)
            const [seedId] = readProvisionalSeeds()
            const entropyId = entropyChildIdOf(
                seedId,
                getKeystoreStore().state.keys,
            )!
            for (const { id, type, parentKeyId } of records) {
                await getProvider().key.store.import(
                    {
                        id,
                        type,
                        privateKey: new Uint8Array(32),
                        metadata: {
                            parentKeyId:
                                parentKeyId === 'entropy'
                                    ? entropyId
                                    : parentKeyId,
                        },
                    } as never,
                    'raw',
                )
            }
            return { seedId, disk: photograph() }
        }

        const mainKey = {
            id: 'draft-main-key',
            type: 'secret-key',
            parentKeyId: 'entropy',
        }

        it('removes a passkey main key with the seed it derives from', async () => {
            const { disk } = await draftWithPasskeyRecords([mainKey])
            expect(keyIdsOn(disk)).toContain(mainKey.id)

            await relaunch(disk)

            expectOnlyTheFirstWallet()
        })

        it('keeps the seed while a passkey hangs off it', async () => {
            const { disk, seedId } = await draftWithPasskeyRecords([
                mainKey,
                {
                    id: 'draft-passkey',
                    type: 'hd-derived-p256',
                    parentKeyId: mainKey.id,
                },
            ])

            await relaunch(disk)

            expect(heldKeyIds()).toEqual(keyIdsOn(disk).sort())
            expect(heldKeyIds()).toContain(seedId)
            expect(readProvisionalSeeds()).toEqual([])
        })
    })
})
