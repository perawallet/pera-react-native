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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { base64 } from '@scure/base'
import {
    createSecretScratch,
    validateMigrations,
    type MigrationUtils,
} from '@algorandfoundation/provider-migrations'
import { assertIdempotent } from '@algorandfoundation/provider-migrations/testing'

vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const driver =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js')
    const errors =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/errors.js')
    const formats = await import('../../__fixtures__/keystoreFormats')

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
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import type { PeraMigrationContext } from '../../types'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../../__fixtures__/fakeStorage'
import {
    decode,
    ed25519FromSeed,
    openData,
    sealCanary13Record,
    sealData,
} from '../../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../../declined'
import {
    isRevisionDeferred,
    resetDeferredRevisions,
} from '../../deferredRevisions'
import { REPAIRS_MODULE_ID } from '../../moduleIds'
import { passkeyMainKeyId } from '../../../passkeyMainKey'
import { REPAIRS_SUPERVISION, superviseRevision } from '../../supervision'
import { migration } from '../0009-readopt-stranded-records'
import { repairsMigrations } from '../index'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle
const ROOT = Uint8Array.from({ length: 96 }, (_, i) => i + 1)
const ENTROPY = new Uint8Array(16).fill(4)
const ALGO25_SEED = new Uint8Array(32).fill(5)
const PIN = new Uint8Array(16).fill(8)

let noteStore: Record<string, string>
let masterKeyForRead: ReturnType<typeof vi.fn>

const register = () =>
    createDeclinedRegister({
        getString: key => noteStore[key],
        set: (key, value) => {
            noteStore[key] = value
        },
    })

const utils = (): MigrationUtils => ({
    revision: {
        module: REPAIRS_MODULE_ID,
        id: migration.id,
        name: migration.name,
    },
    secrets: createSecretScratch().scratch,
})

const context = (storage: FakeKeychainStorage): PeraMigrationContext => ({
    storage,
    subtle,
    masterKeyForRead: masterKeyForRead as () => Promise<Uint8Array>,
    declined: register(),
    getPasskeyAnchorSeedIds: async () => new Set(['wallet-1']),
})

const putFlat = async (
    storage: FakeKeychainStorage,
    record: Record<string, unknown>,
) =>
    storage.set(
        record.id as string,
        await sealCanary13Record(subtle, MASTER_KEY, record),
    )

const algo25Seed = (id = 'algo25-seed') => ({
    id,
    type: 'seed',
    algorithm: 'raw',
    format: 'raw',
    extractable: true,
    keyUsages: ['deriveKey', 'deriveBits'],
    privateKey: ALGO25_SEED,
    metadata: { scheme: 'algo25' },
})

const algo25Child = async (id = 'algo25-child') => {
    const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
        subtle,
        ALGO25_SEED,
    )
    return {
        id,
        type: 'ed25519',
        name: 'Ed25519 Key',
        algorithm: 'EdDSA',
        format: 'raw',
        extractable: true,
        keyUsages: ['sign', 'verify'],
        publicKey,
        privateKey: libsodiumSecretKey,
        metadata: { parentKeyId: 'algo25-seed' },
    }
}

const pinRecord = () => ({
    id: 'pera.pinCode',
    type: 'secret-key',
    name: 'Secret',
    algorithm: 'raw',
    format: 'raw',
    extractable: true,
    keyUsages: [],
    privateKey: PIN,
    metadata: {},
})

const adoptedRoot = async (storage: FakeKeychainStorage, id = 'wallet-1') => {
    storage.set(
        METADATA_PREFIX + id,
        serializeKey({
            id,
            type: 'hd-root-key',
            algorithm: 'raw',
            extractable: true,
            keyUsages: ['deriveKey', 'deriveBits'],
            metadata: { scheme: 'bip39', storage: 'bytes' },
        } as never),
    )
    storage.set(
        MATERIAL_PREFIX + id,
        await sealData(subtle, MASTER_KEY, base64.encode(ROOT)),
    )
}

const entropyRecord = (id = 'entropy-1', parentKeyId = 'wallet-1') => ({
    id,
    type: 'secret-key',
    name: 'Secret',
    algorithm: 'raw',
    format: 'raw',
    extractable: true,
    keyUsages: [],
    privateKey: ENTROPY,
    metadata: { parentKeyId, entropyKey: true },
})

const metadataAt = (storage: FakeKeychainStorage, id: string) => {
    const raw = storage.getString(METADATA_PREFIX + id)
    return raw === undefined
        ? undefined
        : (decode(raw) as {
              type: string
              privateKey?: unknown
              metadata: Record<string, unknown>
          })
}

const materialAt = async (storage: FakeKeychainStorage, id: string) => {
    const sealed = storage.getString(MATERIAL_PREFIX + id)
    return sealed === undefined
        ? undefined
        : base64.decode(await openData(subtle, MASTER_KEY, sealed))
}

const run = (storage: FakeKeychainStorage) =>
    superviseRevision(migration, REPAIRS_SUPERVISION)(context(storage), utils())

describe('0009-readopt-stranded-records', () => {
    let events: MigrationOutcomeEvent[]

    beforeEach(() => {
        resetDeferredRevisions()
        noteStore = {}
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        events = []
        setMigrationOutcomeSink(event => events.push(event))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    it('re-adopts a stranded algo25 seed and its signing child, then drops the flat copies', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        await putFlat(storage, await algo25Child())

        const verdict = await run(storage)

        expect(verdict.result).toEqual({ outcome: 'applied' })
        expect(storage.getString('algo25-seed')).toBeUndefined()
        expect(storage.getString('algo25-child')).toBeUndefined()
        expect(metadataAt(storage, 'algo25-seed')?.privateKey).toBeUndefined()
        expect([...(await materialAt(storage, 'algo25-seed'))!]).toEqual([
            ...ALGO25_SEED,
        ])
        expect(metadataAt(storage, 'algo25-child')).toMatchObject({
            metadata: { parentKeyId: 'algo25-seed', storage: 'bytes' },
        })
        expect((await materialAt(storage, 'algo25-child'))!.length).toBe(48)
        expect(register().read(REPAIRS_MODULE_ID)).toEqual([])
    })

    it('leaves the adopted signing child able to sign for its public key', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        await putFlat(storage, await algo25Child())

        await run(storage)

        const pkcs8 = (await materialAt(storage, 'algo25-child'))!
        const adopted = metadataAt(storage, 'algo25-child')!
        // The driver imports `m/` with these two fields.
        expect(adopted).toMatchObject({
            format: 'pkcs8',
            metadata: { signAlgorithm: { name: 'Ed25519' } },
        })
        const publicKey = adopted.publicKey as Uint8Array
        const privateKey = await subtle.importKey(
            'pkcs8',
            pkcs8 as BufferSource,
            { name: 'Ed25519' },
            false,
            ['sign'],
        )
        const verifyKey = await subtle.importKey(
            'raw',
            publicKey as BufferSource,
            { name: 'Ed25519' },
            false,
            ['verify'],
        )
        const message = new TextEncoder().encode('payload')
        const signature = await subtle.sign('Ed25519', privateKey, message)

        expect(
            await subtle.verify('Ed25519', verifyKey, signature, message),
        ).toBe(true)
    })

    it('restores the record and defers, writing no note, when a write throws mid-adoption', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        const before = storage.entries()
        const set = storage.set.bind(storage)
        storage.set = (key: string, value: string) => {
            if (key.startsWith(METADATA_PREFIX)) throw new Error('mmkv write')
            set(key, value)
        }

        const verdict = await run(storage)

        expect(verdict.result).toEqual({
            outcome: 'deferred',
            reason: 'unavailable',
        })
        expect(isRevisionDeferred(REPAIRS_MODULE_ID, migration.id)).toBe(true)
        expect(storage.entries()).toEqual(before)
        expect(noteStore).toEqual({})
    })

    it('adopts a flat record that carries no secret without sealing any material', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, {
            id: 'public-only',
            type: 'ed25519',
            algorithm: 'EdDSA',
            format: 'raw',
            extractable: true,
            keyUsages: ['verify'],
            publicKey: new Uint8Array(32).fill(3),
            metadata: {},
        })

        const verdict = await run(storage)

        expect(verdict.result).toMatchObject({ outcome: 'applied' })
        expect(storage.getString('public-only')).toBeUndefined()
        expect(metadataAt(storage, 'public-only')).toBeDefined()
        expect(
            storage.getString(MATERIAL_PREFIX + 'public-only'),
        ).toBeUndefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual([])
    })

    it('re-adopts the PIN secret', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, pinRecord())

        await run(storage)

        expect(storage.getString('pera.pinCode')).toBeUndefined()
        expect([...(await materialAt(storage, 'pera.pinCode'))!]).toEqual([
            ...PIN,
        ])
    })

    it('removes each flat copy only through the gate', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())

        await run(storage)

        expect(events).toContainEqual({
            mechanism: 'keystore',
            migrationId: 'keystore-repairs/9',
            operation: 'delete',
            outcome: 'applied',
        })
    })

    it('adopts an entropy record under its visible root, and a second one is left', async () => {
        const storage = fakeStorage({})
        await adoptedRoot(storage)
        await putFlat(storage, entropyRecord())
        await putFlat(storage, entropyRecord('entropy-2'))

        await run(storage)

        const adopted = ['entropy-1', 'entropy-2'].filter(
            id => metadataAt(storage, id) !== undefined,
        )
        expect(adopted).toEqual(['entropy-1'])
        expect(storage.getString('entropy-2')).toBeDefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual(['entropy-2'])
    })

    it('leaves an entropy record whose root is not visible, and notes it', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, entropyRecord('entropy-1', 'missing-root'))

        await run(storage)

        expect(storage.getString('entropy-1')).toBeDefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual(['entropy-1'])
    })

    it('leaves a record whose own material sits beside a secret-named container, and notes it', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, {
            ...algo25Seed(),
            metadata: { scheme: 'algo25', key: { privateKey: PIN } },
        })

        await run(storage)

        expect(storage.getString('algo25-seed')).toBeDefined()
        expect(metadataAt(storage, 'algo25-seed')).toBeUndefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual(['algo25-seed'])
    })

    it('leaves a record that already has a k/ without a note', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        storage.set(
            METADATA_PREFIX + 'algo25-seed',
            serializeKey({
                id: 'algo25-seed',
                type: 'seed',
                metadata: { scheme: 'algo25', storage: 'bytes' },
            } as never),
        )

        await run(storage)

        expect(storage.getString('algo25-seed')).toBeDefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual([])
    })

    it('leaves an iOS passkey credential at its bare id, without a note', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, {
            id: 'cred-1',
            type: 'hd-derived-p256',
            algorithm: 'P256',
            extractable: false,
            keyUsages: ['sign'],
            publicKey: new Uint8Array(32).fill(2),
            privateKey: new Uint8Array(32).fill(3),
            metadata: { origin: 'https://example.com' },
        })

        await run(storage)

        expect(storage.getString('cred-1')).toBeDefined()
        expect(metadataAt(storage, 'cred-1')).toBeUndefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual([])
    })

    it('ignores a record sealed under another key', async () => {
        const storage = fakeStorage({})
        storage.set(
            'foreign',
            await sealCanary13Record(subtle, new Uint8Array(32).fill(1), {
                id: 'foreign',
                type: 'secret-key',
                privateKey: PIN,
                metadata: {},
            }),
        )

        await run(storage)

        expect(storage.getString('foreign')).toBeDefined()
        expect(metadataAt(storage, 'foreign')).toBeUndefined()
    })

    it('keeps an orphaned m/ that holds a different key, and declines the record', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        storage.set(
            MATERIAL_PREFIX + 'algo25-seed',
            await sealData(
                subtle,
                MASTER_KEY,
                base64.encode(new Uint8Array(32).fill(1)),
            ),
        )

        await run(storage)

        expect(storage.getString('algo25-seed')).toBeDefined()
        expect(metadataAt(storage, 'algo25-seed')).toBeUndefined()
        expect([...(await materialAt(storage, 'algo25-seed'))!]).toEqual([
            ...new Uint8Array(32).fill(1),
        ])
        expect(register().read(REPAIRS_MODULE_ID)).toEqual(['algo25-seed'])
    })

    it('adopts a record whose m/ is an orphan holding the same key', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        storage.set(
            MATERIAL_PREFIX + 'algo25-seed',
            await sealData(subtle, MASTER_KEY, base64.encode(ALGO25_SEED)),
        )

        await run(storage)

        expect(storage.getString('algo25-seed')).toBeUndefined()
        expect(metadataAt(storage, 'algo25-seed')).toBeDefined()
    })

    it('mints the passkey main key when it recovers a wallet structure', async () => {
        const storage = fakeStorage({})
        await adoptedRoot(storage)
        await putFlat(storage, entropyRecord())

        await run(storage)

        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('wallet-1')),
        ).toBeDefined()
    })

    it('does nothing, and does not read the master key, with no candidates', async () => {
        const storage = fakeStorage({})

        const verdict = await run(storage)

        expect(masterKeyForRead).not.toHaveBeenCalled()
        expect(verdict.result).toEqual({
            outcome: 'skipped',
            reason: 'nothing-to-do',
        })
    })

    it('defers and touches nothing when the master key cannot be read', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        const before = storage.entries()
        masterKeyForRead.mockRejectedValue(
            Object.assign(new Error('locked'), { code: '-25308' }),
        )

        const verdict = await run(storage)

        expect(verdict.result).toEqual({
            outcome: 'deferred',
            reason: 'locked',
        })
        expect(isRevisionDeferred(REPAIRS_MODULE_ID, migration.id)).toBe(true)
        expect(storage.entries()).toEqual(before)
        expect(noteStore).toEqual({})
    })

    it('restores a record and defers when the gate cannot prove the copy', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        const before = storage.entries()
        const originalSet = storage.set.bind(storage)
        let sealedWrites = 0
        storage.set = (key: string, value: string) => {
            // The proof re-reads m/; corrupting it makes the gate see no copy.
            originalSet(key, value)
            if (key.startsWith(MATERIAL_PREFIX) && ++sealedWrites === 1) {
                originalSet(key, '{"iv":"AAAA","content":"AAAA"}')
            }
        }

        await run(storage)

        expect(storage.getString('algo25-seed')).toBe(before['algo25-seed'])
        expect(
            storage.getString(METADATA_PREFIX + 'algo25-seed'),
        ).toBeUndefined()
    })

    it('is idempotent', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, algo25Seed())
        await putFlat(storage, pinRecord())

        await assertIdempotent({
            migration,
            module: REPAIRS_MODULE_ID,
            context: () => context(storage),
            snapshot: ({ storage: store }) =>
                (store as FakeKeychainStorage).entries(),
        })
    })

    it('has a valid manifest and runs after the derivation relink', () => {
        expect(() =>
            validateMigrations(repairsMigrations, REPAIRS_MODULE_ID),
        ).not.toThrow()
        const ids = repairsMigrations.map(({ id }) => id)
        expect(ids.indexOf(9)).toBeGreaterThan(ids.indexOf(8))
    })
})
