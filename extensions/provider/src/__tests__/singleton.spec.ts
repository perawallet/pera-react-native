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

import { afterEach, describe, test, expect, vi, beforeEach } from 'vitest'

const keystoreMocks = vi.hoisted(() => ({
    clear: vi.fn(),
    decode: vi.fn(),
    storageGetAllKeys: vi.fn(() => [] as string[]),
    storageGetString: vi.fn(),
    storageClearAll: vi.fn(),
    storageTrim: vi.fn(),
}))

const resealMocks = vi.hoisted(() => ({
    resealLegacyMaterialWith: vi.fn(),
    discardLegacyKeyWith: vi.fn(),
}))

vi.mock('react-native-quick-crypto', () => ({ subtle: {} }))

const wipeKeystoreStorage = vi.hoisted(() => vi.fn())
const readSharedKeys = vi.hoisted(() => vi.fn())
vi.mock('../keystore/maintenance', async importOriginal => ({
    ...(await importOriginal<typeof import('../keystore/maintenance')>()),
    wipeKeystoreStorage,
    readSharedKeys,
}))

vi.mock('../keystore/resealLegacyMaterial', () => ({
    resealLegacyMaterialWith: resealMocks.resealLegacyMaterialWith,
    checkLegacyMaterialWith: vi.fn(),
    discardLegacyKeyWith: resealMocks.discardLegacyKeyWith,
}))

vi.mock('@algorandfoundation/react-native-keystore', async () => ({
    ...(await import('../keystore/migrations/__fixtures__/storageFiles'))
        .storageFiles,
    nameInGeneration: (name: string) => name,
    WithKeyStore: () => ({ key: { store: {} } }),
    createReactNativeKeyStore: () => ({
        ready: Promise.resolve(),
        clear: keystoreMocks.clear,
    }),
    decode: keystoreMocks.decode,
    METADATA_PREFIX: 'k/',
    storage: {
        getAllKeys: keystoreMocks.storageGetAllKeys,
        getString: keystoreMocks.storageGetString,
        clearAll: keystoreMocks.storageClearAll,
        trim: keystoreMocks.storageTrim,
    },
}))

// Minimal fake of @tanstack/store's Store for the singleton's keystoreStore
// instance. The singleton uses `state.keys` (read) and is mutated via
// `setState` — neither path needs real subscriptions.
vi.mock('@tanstack/store', () => ({
    Store: class {
        state: { keys: unknown[]; status: string }
        constructor(initial: { keys: unknown[]; status: string }) {
            this.state = { ...initial }
        }
        setState(
            updater: (prev: { keys: unknown[]; status: string }) => {
                keys: unknown[]
                status: string
            },
        ) {
            this.state = updater(this.state)
        }
    },
}))

vi.mock('before-after-hook', () => ({
    default: {
        Collection: class {
            constructor() {}
            before() {}
        },
    },
}))

import {
    getProvider,
    getKeystore,
    getKeystoreStore,
    getKeystoreHooks,
    clearKeystore,
    reconcileKeystore,
    refreshSharedKeys,
    resealLegacyMaterial,
    discardLegacyKey,
} from '../singleton'
import {
    displacedKeyFor,
    logger,
    snapshotLaunchesKeyFor,
} from '@perawallet/wallet-core-shared'
import { KEYSTORE_SNAPSHOT_KEY } from '../keystore/migrations/keystoreSnapshot'
import { peraMigrationNoteStore } from '../keystore/migrationsLedger'
import { PeraProvider } from '../pera-provider'

const resetKeystoreStateForTest = (): void => {
    // The keystoreStore singleton is constructed once at module load. Reset
    // its `state.keys` between tests so one case's seeding doesn't leak into
    // the next.
    const store = getKeystoreStore() as unknown as {
        state: { keys: unknown[]; status: string }
    }
    store.state = { keys: [], status: 'idle' }
}

describe('provider singleton', () => {
    beforeEach(() => {
        keystoreMocks.clear.mockReset()
        wipeKeystoreStorage.mockReset()
        keystoreMocks.decode.mockReset()
        keystoreMocks.storageGetAllKeys.mockReset()
        keystoreMocks.storageGetString.mockReset()
        keystoreMocks.storageClearAll.mockReset()
        keystoreMocks.storageGetAllKeys.mockReturnValue([])
        resetKeystoreStateForTest()
    })

    test('exposes the module-scope PeraProvider, the same instance on every call', () => {
        const provider = getProvider()
        expect(provider).toBeInstanceOf(PeraProvider)
        expect(getProvider()).toBe(provider)
    })

    test('clearKeystore delegates to the keystore instance', async () => {
        keystoreMocks.clear.mockResolvedValue(undefined)

        await clearKeystore()

        expect(keystoreMocks.clear).toHaveBeenCalled()
        expect(keystoreMocks.storageClearAll).not.toHaveBeenCalled()
    })

    test('clearKeystore empties storage directly when the engine cannot clear', async () => {
        keystoreMocks.clear.mockRejectedValue(new Error('hydration failed'))

        await clearKeystore()

        expect(keystoreMocks.storageClearAll).toHaveBeenCalled()
    })

    test('clearKeystore rejects while records survive the direct clear', async () => {
        keystoreMocks.clear.mockRejectedValue(new Error('hydration failed'))
        keystoreMocks.storageGetAllKeys.mockReturnValue(['m/seed-1'])

        await expect(clearKeystore()).rejects.toThrow('hydration failed')

        expect(wipeKeystoreStorage).not.toHaveBeenCalled()
    })

    test('clearKeystore then empties the keystore storage and drops its master key', async () => {
        keystoreMocks.clear.mockResolvedValue(undefined)

        await clearKeystore()

        expect(wipeKeystoreStorage).toHaveBeenCalledTimes(1)
        expect(keystoreMocks.clear.mock.invocationCallOrder[0]).toBeLessThan(
            wipeKeystoreStorage.mock.invocationCallOrder[0],
        )
    })

    test('clearKeystore removes the keystore snapshot, its displaced copy and its launch count', async () => {
        const notes = peraMigrationNoteStore()
        const keys = [
            KEYSTORE_SNAPSHOT_KEY,
            displacedKeyFor(KEYSTORE_SNAPSHOT_KEY),
            snapshotLaunchesKeyFor(KEYSTORE_SNAPSHOT_KEY),
        ]
        for (const key of keys) notes.set(key, '{}')
        keystoreMocks.clear.mockResolvedValue(undefined)

        await clearKeystore()

        expect(keys.map(key => notes.getString(key))).toEqual([
            undefined,
            undefined,
            undefined,
        ])
    })

    test('clearKeystore still drops the master key when the engine clear fails', async () => {
        keystoreMocks.clear.mockRejectedValue(new Error('engine clear failed'))

        await clearKeystore()

        expect(wipeKeystoreStorage).toHaveBeenCalledTimes(1)
    })

    // Bootstrap awaits this rather than a hand-rolled hydrate: the engine loads
    // persisted metadata into the reactive store before `ready` resolves.
    test('getKeystore exposes the engine ready promise', async () => {
        await expect(getKeystore().ready).resolves.toBeUndefined()
    })

    test('getKeystoreStore returns the same TanStack Store instance the keystore extension was wired with', () => {
        const store = getKeystoreStore()
        expect(store).toBeDefined()
        // Same instance across calls — must be a singleton so kms-side
        // subscriptions and the platform keystore agree on state.
        expect(getKeystoreStore()).toBe(store)
    })

    test('getKeystoreHooks returns the same Hook.Collection across calls', () => {
        const hooks = getKeystoreHooks()
        expect(hooks).toBeDefined()
        expect(getKeystoreHooks()).toBe(hooks)
    })

    describe('reconcileKeystore', () => {
        const seedReactiveStore = (keys: { id: string }[]): void => {
            const store = getKeystoreStore() as unknown as {
                state: { keys: unknown[] }
            }
            store.state.keys = keys
        }

        test('leaves the store untouched when the metadata bucket is empty', async () => {
            seedReactiveStore([{ id: 'a' }])
            keystoreMocks.storageGetAllKeys.mockReturnValue([])

            const result = await reconcileKeystore()

            expect(getKeystoreStore().state.keys).toEqual([{ id: 'a' }])
            expect(result).toEqual({ failedIds: [] })
        })

        // Material lives under `m/` and only metadata under `k/`; reading the
        // material bucket would hand `decode` a sealed payload.
        test('reads only the k/ bucket, stripped of its prefix', async () => {
            keystoreMocks.storageGetAllKeys.mockReturnValue(['m/a', 'k/a'])
            keystoreMocks.storageGetString.mockImplementation((key: string) =>
                key === 'k/a' ? '{"meta":"a"}' : 'sealed-a',
            )
            keystoreMocks.decode.mockReturnValue({
                id: 'a',
                type: 'hd-derived-p256',
                algorithm: 'P256',
            })

            await reconcileKeystore()

            expect(keystoreMocks.decode).toHaveBeenCalledExactlyOnceWith(
                '{"meta":"a"}',
            )
            expect(getKeystoreStore().state.keys).toEqual([
                { id: 'a', type: 'hd-derived-p256', algorithm: 'P256' },
            ])
        })

        test('re-seeds the store, adding new keys and refreshing metadata on existing ones', async () => {
            // 'a' is already in the reactive store but stale (no lastUsedAt);
            // 'b' is new. The credential provider (separate process) just bumped
            // 'a'.lastUsedAt in MMKV on use, so reconcile must surface both the
            // new key and the refreshed metadata on the existing one.
            seedReactiveStore([
                {
                    id: 'a',
                    metadata: { origin: 'webauthn.io', userHandle: 'alice' },
                },
            ])
            keystoreMocks.storageGetAllKeys.mockReturnValue(['k/a', 'k/b'])
            keystoreMocks.storageGetString.mockImplementation(
                (key: string) => `{"record":"${key}"}`,
            )
            keystoreMocks.decode.mockImplementation((raw: string) =>
                raw === '{"record":"k/a"}'
                    ? {
                          id: 'a',
                          type: 'hd-derived-p256',
                          algorithm: 'P256',
                          metadata: {
                              origin: 'webauthn.io',
                              userHandle: 'alice',
                              lastUsedAt: 1234,
                          },
                      }
                    : {
                          id: 'b',
                          type: 'hd-derived-p256',
                          algorithm: 'P256',
                          metadata: {
                              origin: 'example.com',
                              userHandle: 'bob',
                          },
                      },
            )

            await reconcileKeystore()

            const keys = getKeystoreStore().state.keys as Array<{
                id: string
                metadata?: { lastUsedAt?: number }
            }>
            expect(keys.find(k => k.id === 'a')?.metadata?.lastUsedAt).toBe(
                1234,
            )
            expect(keys.some(k => k.id === 'b')).toBe(true)
        })

        test('skips entries that fail to decode, keeps the rest, and reports the failures', async () => {
            keystoreMocks.storageGetAllKeys.mockReturnValue(['k/good', 'k/bad'])
            keystoreMocks.storageGetString.mockReturnValue('{"meta":true}')
            keystoreMocks.decode.mockImplementationOnce(() => ({
                id: 'good',
                type: 'algo25',
                algorithm: 'EdDSA',
            }))
            keystoreMocks.decode.mockImplementationOnce(() => {
                throw new Error('decode failed')
            })

            const result = await reconcileKeystore()

            const keys = getKeystoreStore().state.keys as Array<{ id: string }>
            expect(keys).toHaveLength(1)
            expect(keys[0].id).toBe('good')
            expect(result.failedIds).toEqual(['k/bad'])
        })
    })

    describe('refreshSharedKeys', () => {
        test('takes the stored keys, even when another page deleted them all', async () => {
            getKeystoreStore().setState(state => ({
                ...state,
                keys: [{ id: 'a' }] as never,
            }))
            readSharedKeys.mockResolvedValueOnce([])

            await refreshSharedKeys()

            expect(getKeystoreStore().state.keys).toEqual([])
        })

        test('reads again when this page wrote a key during the read', async () => {
            readSharedKeys
                .mockImplementationOnce(async () => {
                    getKeystoreStore().setState(state => ({
                        ...state,
                        keys: [{ id: 'own' }] as never,
                    }))
                    return [{ id: 'theirs' }]
                })
                .mockResolvedValueOnce([{ id: 'own' }, { id: 'theirs' }])

            await refreshSharedKeys()

            expect(getKeystoreStore().state.keys).toEqual([
                { id: 'own' },
                { id: 'theirs' },
            ])
        })
    })

    describe('resealLegacyMaterial', () => {
        afterEach(() => {
            vi.restoreAllMocks()
        })

        test('re-seals under the key the unlock hands over and logs what moved and what did not', async () => {
            const report = {
                resealed: 2,
                unrecoverable: ['pin'],
                legacyKeyRemoved: true,
            }
            resealMocks.resealLegacyMaterialWith.mockResolvedValue(report)
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
            const engineKey = {} as CryptoKey

            await expect(resealLegacyMaterial(engineKey)).resolves.toBe(report)

            expect(resealMocks.resealLegacyMaterialWith).toHaveBeenCalledWith(
                expect.objectContaining({
                    engineKey,
                    databaseName: 'keystore',
                }),
            )
            expect(warn).toHaveBeenCalledWith(expect.any(String), {
                ids: ['pin'],
            })
            expect(info).toHaveBeenCalledWith(expect.any(String), {
                resealed: 2,
            })
        })

        test('logs nothing for a profile with nothing to move', async () => {
            resealMocks.resealLegacyMaterialWith.mockResolvedValue({
                resealed: 0,
                unrecoverable: [],
                legacyKeyRemoved: false,
            })
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const info = vi.spyOn(logger, 'info').mockImplementation(() => {})

            await resealLegacyMaterial({} as CryptoKey)

            expect(warn).not.toHaveBeenCalled()
            expect(info).not.toHaveBeenCalled()
        })
    })

    describe('discardLegacyKey', () => {
        afterEach(() => {
            vi.restoreAllMocks()
        })

        test('warns with the records the vault key cannot open when a key is discarded', async () => {
            resealMocks.discardLegacyKeyWith.mockResolvedValue({
                unrecoverable: ['seed-1'],
                legacyKeyRemoved: true,
            })
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const engineKey = {} as CryptoKey

            await discardLegacyKey(engineKey)

            expect(resealMocks.discardLegacyKeyWith).toHaveBeenCalledWith(
                expect.objectContaining({
                    engineKey,
                    databaseName: 'keystore',
                }),
            )
            expect(warn).toHaveBeenCalledWith(expect.any(String), {
                ids: ['seed-1'],
            })
        })

        test('logs nothing when there was no key to discard', async () => {
            resealMocks.discardLegacyKeyWith.mockResolvedValue({
                unrecoverable: [],
                legacyKeyRemoved: false,
            })
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            await discardLegacyKey({} as CryptoKey)

            expect(warn).not.toHaveBeenCalled()
        })
    })
})
