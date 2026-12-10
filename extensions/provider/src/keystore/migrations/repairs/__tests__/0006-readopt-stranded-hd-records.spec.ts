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
    validateMigrations,
    type MigrationUtils,
} from '@algorandfoundation/provider-migrations'
import { assertIdempotent } from '@algorandfoundation/provider-migrations/testing'

// See 0002-lift-nested-material.spec.ts (preflight) for why the package root
// is mocked and why the prefixes/`serializeKey`/`MasterKeyNotFoundError`
// still come from its real dist while `sealData`/`openData`/`decode` cannot.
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

vi.mock('../../deferredRevisions', () => ({
    deferRevisionToNextLaunch: vi.fn(),
}))

import {
    MasterKeyNotFoundError,
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import type { PeraMigrationContext } from '../../types'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../../__fixtures__/fakeStorage'
import {
    canary13DerivedChild,
    decode,
    openData,
    sealCanary13Record,
} from '../../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../../declined'
import { deferRevisionToNextLaunch } from '../../deferredRevisions'
import { passkeyMainKeyId } from '../../../passkeyMainKey'
import { migration } from '../0006-readopt-stranded-hd-records'
import { REPAIRS_MODULE_ID, repairsMigrations } from '../index'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle
const ROOT = Uint8Array.from({ length: 96 }, (_, i) => i + 1)
const ENTROPY = new Uint8Array(16).fill(4)

let noteStore: Record<string, string>
let masterKeyForRead: ReturnType<typeof vi.fn>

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
    declined: createDeclinedRegister({
        getString: key => noteStore[key],
        set: (key, value) => {
            noteStore[key] = value
        },
    }),
})

const declinedIds = () =>
    createDeclinedRegister({
        getString: key => noteStore[key],
        set: () => {},
    }).read(REPAIRS_MODULE_ID)

const flatRoot = (id = 'wallet-1') => ({
    id,
    type: 'seed',
    algorithm: 'raw',
    format: 'raw',
    extractable: true,
    keyUsages: ['deriveKey', 'deriveBits'],
    privateKey: ROOT,
    metadata: { scheme: 'bip39' },
})

const flatEntropy = (id = 'entropy-1', parentKeyId = 'wallet-1') => ({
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

const putFlat = async (
    storage: FakeKeychainStorage,
    record: Record<string, unknown>,
) => {
    storage.set(
        record.id as string,
        await sealCanary13Record(subtle, MASTER_KEY, record),
    )
}

/** The root as upstream's adoption leaves it: `k/` + `m/`. */
const putAdoptedRoot = async (storage: FakeKeychainStorage, id: string) => {
    const { privateKey: _privateKey, ...meta } = flatRoot(id)
    storage.set(
        METADATA_PREFIX + id,
        serializeKey({
            ...meta,
            type: 'hd-root-key',
            metadata: { ...meta.metadata, storage: 'bytes' },
        }),
    )
    const { sealData } = await import('../../__fixtures__/keystoreFormats')
    storage.set(
        MATERIAL_PREFIX + id,
        await sealData(subtle, MASTER_KEY, base64.encode(ROOT)),
    )
}

const materialOf = async (storage: FakeKeychainStorage, id: string) => {
    const sealed = storage.getString(MATERIAL_PREFIX + id)
    return sealed === undefined
        ? undefined
        : base64.decode(await openData(subtle, MASTER_KEY, sealed))
}

const metadataOf = (storage: FakeKeychainStorage, id: string) => {
    const raw = storage.getString(METADATA_PREFIX + id)
    return raw === undefined
        ? undefined
        : (decode(raw) as {
              type: string
              privateKey?: unknown
              metadata: Record<string, unknown>
          })
}

describe('0006-readopt-stranded-hd-records', () => {
    beforeEach(() => {
        noteStore = {}
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        vi.mocked(deferRevisionToNextLaunch).mockClear()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    it('re-adopts a stranded entropy record under its visible root', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        await putFlat(storage, flatEntropy())

        await migration.up(context(storage), utils())

        expect(storage.getString('entropy-1')).toBeUndefined()
        expect(metadataOf(storage, 'entropy-1')).toMatchObject({
            type: 'secret-key',
            metadata: {
                parentKeyId: 'wallet-1',
                entropyKey: true,
                storage: 'bytes',
            },
        })
        expect(metadataOf(storage, 'entropy-1')?.privateKey).toBeUndefined()
        expect(await materialOf(storage, 'entropy-1')).toEqual(ENTROPY)
    })

    it('re-adopts a stranded root, then its stranded entropy', async () => {
        const storage = fakeStorage({})
        // Entropy first in storage order: roots must still be taken first.
        await putFlat(storage, flatEntropy())
        await putFlat(storage, flatRoot())

        await migration.up(context(storage), utils())

        expect(storage.getAllKeys().sort()).toEqual(
            [
                METADATA_PREFIX + 'entropy-1',
                METADATA_PREFIX + 'wallet-1',
                MATERIAL_PREFIX + 'entropy-1',
                MATERIAL_PREFIX + 'wallet-1',
            ].sort(),
        )
        expect(metadataOf(storage, 'wallet-1')).toMatchObject({
            type: 'hd-root-key',
            metadata: { scheme: 'bip39', storage: 'bytes' },
        })
        expect(await materialOf(storage, 'wallet-1')).toEqual(ROOT)
        expect(await materialOf(storage, 'entropy-1')).toEqual(ENTROPY)
    })

    it('mints the passkey main key a recovered wallet missed', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        await putFlat(storage, flatEntropy())

        await migration.up(
            {
                ...context(storage),
                getPasskeyAnchorSeedIds: async () => new Set(['wallet-1']),
            },
            utils(),
        )

        expect(
            metadataOf(storage, passkeyMainKeyId('wallet-1'))?.metadata,
        ).toMatchObject({ parentKeyId: 'entropy-1' })
    })

    it('leaves an entropy record flat when its root is nowhere visible', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, flatEntropy('entropy-1', 'gone-wallet'))

        await migration.up(context(storage), utils())

        expect(storage.getString('entropy-1')).toBeDefined()
        expect(metadataOf(storage, 'entropy-1')).toBeUndefined()
        expect(declinedIds()).toEqual(['entropy-1'])
    })

    it('leaves an entropy record flat when its root already has an entropy child', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        storage.set(
            METADATA_PREFIX + 'entropy-live',
            serializeKey({
                ...flatEntropy('entropy-live'),
                privateKey: undefined,
            }),
        )
        await putFlat(storage, flatEntropy('entropy-old'))

        await migration.up(context(storage), utils())

        expect(storage.getString('entropy-old')).toBeDefined()
        expect(metadataOf(storage, 'entropy-old')).toBeUndefined()
        expect(declinedIds()).toEqual(['entropy-old'])
    })

    it('never overwrites a record that is already visible', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        const visible = storage.getString(METADATA_PREFIX + 'wallet-1')
        await putFlat(storage, flatRoot())

        await migration.up(context(storage), utils())

        expect(storage.getString(METADATA_PREFIX + 'wallet-1')).toBe(visible)
        expect(storage.getString('wallet-1')).toBeDefined()
    })

    it('leaves algo25 seeds, passkey credentials, the PIN and HD-derived children alone', async () => {
        const storage = fakeStorage({})
        const others = [
            { ...flatRoot('algo25-seed'), metadata: { scheme: 'algo25' } },
            {
                id: 'pera.pinCode',
                type: 'secret-key',
                privateKey: new Uint8Array(16).fill(8),
                metadata: {},
            },
            {
                id: 'cred-1',
                type: 'hd-derived-p256',
                publicKey: new Uint8Array(32).fill(2),
                privateKey: new Uint8Array(32).fill(3),
            },
            canary13DerivedChild({
                id: 'child-1',
                parentKeyId: 'wallet-1',
                rootPrivateKey: ROOT,
            }) as unknown as Record<string, unknown>,
        ]
        for (const record of others) await putFlat(storage, record)
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual([])
    })

    it('rolls a record back and keeps the flat copy when a write fails', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        await putFlat(storage, flatEntropy())
        const flat = storage.getString('entropy-1')
        const set = storage.set.bind(storage)
        storage.set = (key, value) => {
            if (key === METADATA_PREFIX + 'entropy-1') {
                throw new Error('MMKV write failed')
            }
            set(key, value)
        }

        await migration.up(context(storage), utils())

        expect(storage.getString('entropy-1')).toBe(flat)
        expect(storage.getString(MATERIAL_PREFIX + 'entropy-1')).toBeUndefined()
        expect(storage.getString(METADATA_PREFIX + 'entropy-1')).toBeUndefined()
        expect(declinedIds()).toEqual(['entropy-1'])
    })

    it('defers to the next launch, untouched, when the Keychain returns no master key', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')
        await putFlat(storage, flatEntropy())
        const before = storage.entries()
        masterKeyForRead.mockRejectedValue(new MasterKeyNotFoundError())

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(deferRevisionToNextLaunch).toHaveBeenCalledWith(
            REPAIRS_MODULE_ID,
            migration.id,
        )
    })

    it('defers to the next launch when the master key read fails', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, flatEntropy())
        masterKeyForRead.mockRejectedValue(new Error('keychain busy'))

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        expect(deferRevisionToNextLaunch).toHaveBeenCalledOnce()
    })

    it('reads no master key when nothing is stranded', async () => {
        const storage = fakeStorage({})
        await putAdoptedRoot(storage, 'wallet-1')

        await migration.up(context(storage), utils())

        expect(masterKeyForRead).not.toHaveBeenCalled()
        expect(deferRevisionToNextLaunch).not.toHaveBeenCalled()
    })

    it('skips a flat record it cannot open', async () => {
        const storage = fakeStorage({ foreign: 'not a sealed record' })
        await putAdoptedRoot(storage, 'wallet-1')
        await putFlat(storage, flatEntropy())

        await migration.up(context(storage), utils())

        expect(storage.getString('foreign')).toBe('not a sealed record')
        expect(await materialOf(storage, 'entropy-1')).toEqual(ENTROPY)
    })

    it('is idempotent', async () => {
        const storage = fakeStorage({})
        await putFlat(storage, flatRoot())
        await putFlat(storage, flatEntropy())

        await assertIdempotent({
            migration,
            context: () => context(storage),
            snapshot: ({ storage: store }) =>
                (store as FakeKeychainStorage).entries(),
        })
    })

    it('has a valid manifest and runs before the derivation relink', () => {
        expect(() =>
            validateMigrations(repairsMigrations, REPAIRS_MODULE_ID),
        ).not.toThrow()
        expect(repairsMigrations.find(({ id }) => id === migration.id)).toBe(
            migration,
        )
    })
})
