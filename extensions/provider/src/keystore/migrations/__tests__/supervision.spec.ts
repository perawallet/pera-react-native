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

// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { base64 } from '@scure/base'
import {
    createSecretScratch,
    type Migration,
    type MigrationUtils,
} from '@algorandfoundation/provider-migrations'

vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const driver =
        await import('../../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js')
    const errors =
        await import('../../../../node_modules/@algorandfoundation/react-native-keystore/dist/errors.js')
    const formats = await import('../__fixtures__/keystoreFormats')

    return {
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: formats.sealData,
        openData: formats.openData,
        decode: formats.decode,
    }
})

import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    MasterKeyNotFoundError,
    openData,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import type { PeraMigrationContext } from '../types'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../__fixtures__/fakeStorage'
import { sealCanary13Record, sealData } from '../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../declined'
import {
    isRevisionDeferred,
    resetDeferredRevisions,
} from '../deferredRevisions'
import { PREFLIGHT_MODULE_ID, REPAIRS_MODULE_ID } from '../moduleIds'
import {
    PREFLIGHT_SUPERVISION,
    REPAIRS_SUPERVISION,
    SHADOW_RETIREMENT_SUPERVISION,
    superviseRevision,
    type SupervisionPolicy,
} from '../supervision'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle

let noteStore: Record<string, string>
let masterKeyForRead: ReturnType<typeof vi.fn>

const keychainError = (code: string): Error =>
    Object.assign(new Error('raw keychain message'), { code })

const context = (storage: FakeKeychainStorage): PeraMigrationContext => ({
    storage,
    subtle,
    masterKeyForRead: masterKeyForRead as () => Promise<Uint8Array>,
    declined: createDeclinedRegister({
        getString: key => noteStore[key],
        set: (key, value) => {
            noteStore[key] = value
        },
    }),
})

const utils = (module: string, id = 1): MigrationUtils => ({
    revision: { module, id, name: `r${id}` },
    secrets: createSecretScratch().scratch,
})

const revision = (
    up: Migration<PeraMigrationContext>['up'],
): Migration<PeraMigrationContext> => ({ id: 1, name: 'fake', up })

const run = (
    up: Migration<PeraMigrationContext>['up'],
    storage: FakeKeychainStorage,
    policy: SupervisionPolicy = REPAIRS_SUPERVISION,
    module = REPAIRS_MODULE_ID,
) => superviseRevision(revision(up), policy)(context(storage), utils(module))

const material = (bytes: Uint8Array) =>
    sealData(subtle, MASTER_KEY, base64.encode(bytes))

const putFlat = async (
    storage: FakeKeychainStorage,
    record: Record<string, unknown>,
) =>
    storage.set(
        record.id as string,
        await sealCanary13Record(subtle, MASTER_KEY, record),
    )

const KEY = new Uint8Array(16).fill(4)

/** A flat record with its `m/` copy: the shape a shadow or a stranded record has. */
const seedShadow = async (
    storage: FakeKeychainStorage,
    id: string,
    sealedKey = KEY,
) => {
    await putFlat(storage, {
        id,
        type: 'secret-key',
        privateKey: KEY,
        metadata: {},
    })
    storage.set(MATERIAL_PREFIX + id, await material(sealedKey))
}

describe('superviseRevision', () => {
    beforeEach(() => {
        resetDeferredRevisions()
        noteStore = {}
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    describe('faults under the repairs policy', () => {
        it('defers on a locked Keychain and records nothing as declined', async () => {
            masterKeyForRead.mockRejectedValue(keychainError('-25308'))

            const verdict = await run(
                async (
                    { masterKeyForRead: read, declined },
                    { revision: { module } },
                ) => {
                    try {
                        await read()
                    } catch {
                        declined.record(module, ['a', 'b'])
                    }
                },
                fakeStorage({}),
            )

            expect(verdict.result).toEqual({
                outcome: 'deferred',
                reason: 'locked',
            })
            expect(isRevisionDeferred(REPAIRS_MODULE_ID, 1)).toBe(true)
            expect(noteStore).toEqual({})
            expect(verdict.counts).toMatchObject({ deferred: 2, declined: 0 })
        })

        it('reports a missing master key as undecryptable', async () => {
            masterKeyForRead.mockRejectedValue(new MasterKeyNotFoundError())

            const verdict = await run(async ({ masterKeyForRead: read }) => {
                await read().catch(() => undefined)
            }, fakeStorage({}))

            expect(verdict.result).toEqual({
                outcome: 'deferred',
                reason: 'undecryptable',
            })
        })

        it('defers when a storage call throws, even if the body swallowed it', async () => {
            const storage = fakeStorage({})
            storage.set = () => {
                throw new Error('mmkv write failed')
            }

            const verdict = await run(async ({ storage: store, declined }) => {
                try {
                    store.set('k/a', 'x')
                } catch {
                    declined.record(REPAIRS_MODULE_ID, ['a'])
                }
            }, storage)

            expect(verdict.result).toEqual({
                outcome: 'deferred',
                reason: 'unavailable',
            })
            expect(noteStore).toEqual({})
        })

        it('applies the buffered notes, forgets first, when the revision applied', async () => {
            const storage = fakeStorage({})
            createDeclinedRegister({
                getString: key => noteStore[key],
                set: (key, value) => {
                    noteStore[key] = value
                },
            }).record(REPAIRS_MODULE_ID, ['stale', 'again'])

            const verdict = await run(async ({ declined }) => {
                declined.record(REPAIRS_MODULE_ID, ['again'])
                declined.forget(REPAIRS_MODULE_ID, ['stale', 'again'])
            }, storage)

            const register = createDeclinedRegister({
                getString: key => noteStore[key],
                set: () => {},
            })
            expect(register.read(REPAIRS_MODULE_ID)).toEqual(['again'])
            expect(verdict.counts).toMatchObject({ declined: 1 })
        })
    })

    describe('a rejecting body', () => {
        it('is reported failed and deferred, and resolves, for repairs', async () => {
            const verdict = await run(async () => {
                throw new Error('bug')
            }, fakeStorage({}))

            expect(verdict.result).toEqual({
                outcome: 'failed',
                reason: 'threw',
            })
            expect(isRevisionDeferred(REPAIRS_MODULE_ID, 1)).toBe(true)
        })

        it('rejects for preflight', async () => {
            await expect(
                run(
                    async () => {
                        throw new Error('bug')
                    },
                    fakeStorage({}),
                    PREFLIGHT_SUPERVISION,
                    PREFLIGHT_MODULE_ID,
                ),
            ).rejects.toThrow('bug')
        })
    })

    describe('a swallowed storage fault under the preflight policy', () => {
        it('defers and keeps the held delete when a later write throws', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x')
            const set = storage.set.bind(storage)
            storage.set = (key: string, value: string) => {
                if (key === 'k/b') throw new Error('mmkv write failed')
                set(key, value)
            }

            const verdict = await run(
                async ({ storage: store }) => {
                    store.remove('x')
                    try {
                        store.set('k/b', 'v')
                    } catch {
                        // the body moves on to its next record
                    }
                },
                storage,
                PREFLIGHT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(verdict.result).toEqual({
                outcome: 'deferred',
                reason: 'unavailable',
            })
            expect(isRevisionDeferred(PREFLIGHT_MODULE_ID, 1)).toBe(true)
            expect(storage.getString('x')).toBeDefined()
        })

        it('records nothing as declined for a write that failed', async () => {
            const storage = fakeStorage({})
            storage.set = () => {
                throw new Error('mmkv write failed')
            }

            const verdict = await run(
                async ({ storage: store, declined }) => {
                    try {
                        store.set('k/a', 'x')
                    } catch {
                        declined.record(PREFLIGHT_MODULE_ID, ['a'])
                    }
                },
                storage,
                PREFLIGHT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(verdict.result).toMatchObject({ outcome: 'deferred' })
            expect(noteStore).toEqual({})
        })

        it('records a deliberate decline once the revision applied', async () => {
            const verdict = await run(
                async ({ declined }) => {
                    declined.record(PREFLIGHT_MODULE_ID, ['a'])
                },
                fakeStorage({}),
                PREFLIGHT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(verdict.counts).toMatchObject({ declined: 1 })
            expect(
                createDeclinedRegister({
                    getString: key => noteStore[key],
                    set: () => {},
                }).read(PREFLIGHT_MODULE_ID),
            ).toEqual(['a'])
        })
    })

    describe('secret-destroying mutations', () => {
        it('reads a held flat remove as gone and leaves the device until the proof', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x')
            const seen: Record<string, unknown> = {}

            const verdict = await run(async ({ storage: store }) => {
                store.remove('x')
                seen.value = store.getString('x')
                seen.keys = store.getAllKeys()
                seen.deviceDuring = storage.getString('x')
            }, storage)

            expect(seen.value).toBeUndefined()
            expect(seen.keys).not.toContain('x')
            expect(seen.deviceDuring).toBeDefined()
            expect(storage.getString('x')).toBeUndefined()
            expect(verdict.result).toEqual({ outcome: 'applied' })
            expect(verdict.counts).toMatchObject({ changed: 1 })
        })

        it('holds a remove of m/ until the flat record proves the same key', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'cred')

            await run(async ({ storage: store }) => {
                store.remove(MATERIAL_PREFIX + 'cred')
            }, storage)

            expect(storage.getString(MATERIAL_PREFIX + 'cred')).toBeUndefined()
        })

        it('keeps the copy and declines the record on a mismatch, for repairs', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x', new Uint8Array(16).fill(1))

            const verdict = await run(async ({ storage: store }) => {
                store.remove('x')
            }, storage)

            expect(storage.getString('x')).toBeDefined()
            expect(Object.values(noteStore)).toEqual(['["x"]'])
            expect(verdict.counts).toMatchObject({ declined: 1, refused: 1 })
        })

        it('keeps the copy and defers the revision on a mismatch, for preflight', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x', new Uint8Array(16).fill(1))

            const verdict = await run(
                async ({ storage: store }) => {
                    store.remove('x')
                },
                storage,
                PREFLIGHT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(storage.getString('x')).toBeDefined()
            expect(verdict.result).toEqual({
                outcome: 'refused',
                reason: 'mismatch',
            })
            expect(isRevisionDeferred(PREFLIGHT_MODULE_ID, 1)).toBe(true)
        })

        it('keeps the copy and declines it on a mismatch, without deferring, for shadow retirement', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x', new Uint8Array(16).fill(1))

            const verdict = await run(
                async ({ storage: store }) => {
                    store.remove('x')
                },
                storage,
                SHADOW_RETIREMENT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(storage.getString('x')).toBeDefined()
            expect(verdict.result).toEqual({ outcome: 'applied' })
            expect(verdict.counts).toMatchObject({ declined: 1, refused: 1 })
            expect(isRevisionDeferred(PREFLIGHT_MODULE_ID, 1)).toBe(false)
        })

        it('keeps the copy and defers when the master key cannot be read to prove it', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x')
            masterKeyForRead.mockRejectedValue(keychainError('-25308'))

            const verdict = await run(async ({ storage: store }) => {
                store.remove('x')
            }, storage)

            expect(storage.getString('x')).toBeDefined()
            expect(verdict.result).toEqual({
                outcome: 'deferred',
                reason: 'locked',
            })
            expect(noteStore).toEqual({})
        })

        it('removes a key the run created, and an authorized removal, at once', async () => {
            const storage = fakeStorage({ keep: 'existing' })
            await seedShadow(storage, 'x')
            const seen: Record<string, unknown> = {}

            await run(async ({ storage: store }) => {
                store.set('fresh', 'value')
                store.remove('fresh')
                seen.fresh = storage.getString('fresh')

                const supervised = store as unknown as {
                    removeAuthorized: (
                        authorization: unknown,
                        key: string,
                    ) => void
                }
                supervised.removeAuthorized({ proved: 1 }, 'x')
                seen.authorized = storage.getString('x')
            }, storage)

            expect(seen).toEqual({ fresh: undefined, authorized: undefined })
        })

        it('holds a rewrite of k/ that strips a secret until the owner m/ proves it', async () => {
            const storage = fakeStorage({})
            const stored = serializeKey({
                id: 'derived',
                type: 'hd-derived-ed25519',
                metadata: {
                    rootKey: {
                        id: 'root',
                        privateKey: new Uint8Array(64).fill(11),
                    },
                },
            } as never)
            const stripped = serializeKey({
                id: 'derived',
                type: 'hd-derived-ed25519',
                metadata: {},
            } as never)
            storage.set(METADATA_PREFIX + 'derived', stored)
            storage.set(
                MATERIAL_PREFIX + 'root',
                await material(new Uint8Array(64).fill(11)),
            )
            const seen: Record<string, unknown> = {}

            await run(async ({ storage: store }) => {
                store.set(METADATA_PREFIX + 'derived', stripped)
                seen.body = store.getString(METADATA_PREFIX + 'derived')
                seen.device = storage.getString(METADATA_PREFIX + 'derived')
            }, storage)

            expect(seen.body).toBe(stripped)
            expect(seen.device).toBe(stored)
            expect(storage.getString(METADATA_PREFIX + 'derived')).toBe(
                stripped,
            )
        })

        it('cancels a hold when the body writes the key again', async () => {
            const storage = fakeStorage({})
            await seedShadow(storage, 'x')

            await run(async ({ storage: store }) => {
                store.remove('x')
                store.set('x', 'replacement')
            }, storage)

            expect(storage.getString('x')).toBe('replacement')
        })
    })

    describe('counts and verdicts', () => {
        it('counts the records whose value changed', async () => {
            const storage = fakeStorage({ 'k/a': '1', 'm/a': '1', 'k/b': '1' })

            const verdict = await run(async ({ storage: store }) => {
                store.set('k/a', '2')
                store.set('m/a', '2')
                store.set('k/b', '1')
            }, storage)

            expect(verdict.result).toEqual({ outcome: 'applied' })
            expect(verdict.counts).toEqual({
                changed: 1,
                declined: 0,
                deferred: 0,
                refused: 0,
            })
        })

        it('is skipped as nothing to do when nothing changed or was declined', async () => {
            const verdict = await run(async () => {}, fakeStorage({}))

            expect(verdict.result).toEqual({
                outcome: 'skipped',
                reason: 'nothing-to-do',
            })
        })

        it('runs a revision whose context is empty', async () => {
            const up = vi.fn()

            const verdict = await superviseRevision(
                { id: 1, name: 'fake', up },
                REPAIRS_SUPERVISION,
            )({} as PeraMigrationContext, utils(REPAIRS_MODULE_ID))

            expect(up).toHaveBeenCalledOnce()
            expect(verdict.result.outcome).toBe('skipped')
        })

        it('counts decrypt rejections for preflight, one per record that did not open', async () => {
            const storage = fakeStorage({})
            await putFlat(storage, { id: 'foreign', type: 'secret-key' })
            await putFlat(storage, { id: 'foreign-2', type: 'secret-key' })

            const verdict = await run(
                async ({ storage: store, subtle: host }) => {
                    for (const key of store.getAllKeys()) {
                        await openData(
                            host,
                            new Uint8Array(32).fill(1),
                            store.getString(key)!,
                        ).catch(() => undefined)
                    }
                },
                storage,
                PREFLIGHT_SUPERVISION,
                PREFLIGHT_MODULE_ID,
            )

            expect(verdict.undecryptable).toBe(2)
        })
    })
})
