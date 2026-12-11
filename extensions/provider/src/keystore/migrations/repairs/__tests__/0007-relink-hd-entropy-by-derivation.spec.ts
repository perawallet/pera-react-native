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
import { base64, hex } from '@scure/base'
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
    decode,
    openData,
    sealCanary13Record,
    sealData,
} from '../../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../../declined'
import { deferRevisionToNextLaunch } from '../../deferredRevisions'
import { passkeyMainKeyId } from '../../../passkeyMainKey'
import { migration } from '../0007-relink-hd-entropy-by-derivation'
import { REPAIRS_MODULE_ID, repairsMigrations } from '../index'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle

// The entropy and the XHD root kms derives from it (vector in xhdRoot.spec.ts).
const ENTROPY = new Uint8Array(16).fill(4)
const ROOT = hex.decode(
    '50b21cea357b9983f0b99b131bb0b360bc397eb52389276898a703cf97134040cef1b6abc9a2fa6e6a774e1b511b4c4be321f200d6200f7e4e520d3a65fbdd5585a1dcdd7fa3eca5c6538bb954950b209a4f4a9f32bcea9d823afc00227df8d7',
)
// Valid BIP39 entropy that derives some other wallet.
const OTHER_ENTROPY = new Uint8Array(32).fill(0xa5)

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

const putSplit = async (
    storage: FakeKeychainStorage,
    record: Record<string, unknown>,
    material?: Uint8Array,
) => {
    const id = record.id as string
    storage.set(METADATA_PREFIX + id, serializeKey(record as never))
    if (material) {
        storage.set(
            MATERIAL_PREFIX + id,
            await sealData(subtle, MASTER_KEY, base64.encode(material)),
        )
    }
}

const putRoot = (storage: FakeKeychainStorage, id = 'wallet-1') =>
    putSplit(
        storage,
        {
            id,
            type: 'hd-root-key',
            algorithm: 'raw',
            extractable: true,
            keyUsages: ['deriveKey', 'deriveBits'],
            metadata: { scheme: 'bip39', storage: 'bytes' },
        },
        ROOT,
    )

const secretRecord = (id: string, metadata: Record<string, unknown>) => ({
    id,
    type: 'secret-key',
    algorithm: 'raw',
    extractable: false,
    keyUsages: [],
    metadata: { storage: 'bytes', name: 'Secret', ...metadata },
    version: 1,
})

const putEntropyChild = (
    storage: FakeKeychainStorage,
    id: string,
    material?: Uint8Array,
    parentKeyId = 'wallet-1',
) =>
    putSplit(
        storage,
        secretRecord(id, { parentKeyId, entropyKey: true }),
        material,
    )

const metadataOf = (storage: FakeKeychainStorage, id: string) => {
    const raw = storage.getString(METADATA_PREFIX + id)
    return raw === undefined
        ? undefined
        : (decode(raw) as { id: string; metadata: Record<string, unknown> })
}

const materialOf = async (storage: FakeKeychainStorage, id: string) => {
    const sealed = storage.getString(MATERIAL_PREFIX + id)
    return sealed === undefined
        ? undefined
        : base64.decode(await openData(subtle, MASTER_KEY, sealed))
}

/** Ids of the records the app's `entropyChildIdOf` would accept for `rootId`. */
const linkedEntropyIds = (storage: FakeKeychainStorage, rootId = 'wallet-1') =>
    storage
        .getAllKeys()
        .filter(key => key.startsWith(METADATA_PREFIX))
        .map(key => decode(storage.getString(key)!))
        .filter(record => {
            const meta = (record.metadata ?? {}) as Record<string, unknown>
            return (
                record.type === 'secret-key' &&
                meta.parentKeyId === rootId &&
                meta.entropyKey === true
            )
        })
        .map(record => record.id)

const linkedEntropyMaterial = async (
    storage: FakeKeychainStorage,
    rootId = 'wallet-1',
) => {
    const ids = linkedEntropyIds(storage, rootId)
    expect(ids).toHaveLength(1)
    return materialOf(storage, ids[0])
}

describe('0007-relink-hd-entropy-by-derivation', () => {
    beforeEach(() => {
        noteStore = {}
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        vi.mocked(deferRevisionToNextLaunch).mockClear()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    it('links a listed secret whose entropy metadata was lost', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        const unlinked = secretRecord('lost-entropy', {})
        await putSplit(storage, unlinked, ENTROPY)

        await migration.up(context(storage), utils())

        expect(await linkedEntropyMaterial(storage)).toEqual(ENTROPY)
        expect(metadataOf(storage, 'lost-entropy')?.metadata).toEqual(
            unlinked.metadata,
        )
        expect(declinedIds()).toEqual([])
    })

    it('links entropy still linked to a root id that no longer exists', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'orphan', ENTROPY, 'retired-root')

        await migration.up(context(storage), utils())

        expect(await linkedEntropyMaterial(storage)).toEqual(ENTROPY)
    })

    it('recovers entropy from an m/ bucket whose k/ is gone', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        storage.set(
            MATERIAL_PREFIX + 'headless',
            await sealData(subtle, MASTER_KEY, base64.encode(ENTROPY)),
        )

        await migration.up(context(storage), utils())

        expect(await linkedEntropyMaterial(storage)).toEqual(ENTROPY)
    })

    it('recovers entropy from a flat record linked elsewhere', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        storage.set(
            'flat-entropy',
            await sealCanary13Record(subtle, MASTER_KEY, {
                ...secretRecord('flat-entropy', {
                    parentKeyId: 'gone-wallet',
                    entropyKey: true,
                }),
                privateKey: ENTROPY,
            }),
        )

        await migration.up(context(storage), utils())

        expect(await linkedEntropyMaterial(storage)).toEqual(ENTROPY)
        expect(storage.getString('flat-entropy')).toBeDefined()
    })

    it('retires an unreadable entropy child once a verified copy is linked', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'unreadable')
        storage.set(MATERIAL_PREFIX + 'unreadable', 'sealed under another key')
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)

        await migration.up(context(storage), utils())

        expect(await linkedEntropyMaterial(storage)).toEqual(ENTROPY)
        expect(metadataOf(storage, 'unreadable')?.metadata).toEqual({
            storage: 'bytes',
            name: 'Secret',
            parentKeyId: 'wallet-1',
            staleEntropyKey: true,
        })
        expect(storage.getString(MATERIAL_PREFIX + 'unreadable')).toBe(
            'sealed under another key',
        )
    })

    it('retires a linked child holding another wallet’s entropy beside a valid one', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'wrong', OTHER_ENTROPY)
        await putEntropyChild(storage, 'right', ENTROPY)

        await migration.up(context(storage), utils())

        expect(linkedEntropyIds(storage)).toEqual(['right'])
        expect(metadataOf(storage, 'wrong')?.metadata.staleEntropyKey).toBe(
            true,
        )
    })

    it('never links entropy that derives a different wallet', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putSplit(storage, secretRecord('other', {}), OTHER_ENTROPY)
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual(['wallet-1'])
    })

    it('leaves an unrecoverable wallet exactly as found, unreadable child included', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'unreadable')
        storage.set(MATERIAL_PREFIX + 'unreadable', 'sealed under another key')
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual(['wallet-1'])
    })

    it('writes nothing for a wallet whose entropy is already linked and valid', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'entropy-1', ENTROPY)
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual([])
    })

    it('skips a root it cannot open', async () => {
        const storage = fakeStorage({})
        await putSplit(storage, {
            id: 'wallet-1',
            type: 'hd-root-key',
            metadata: { scheme: 'bip39' },
        })
        storage.set(MATERIAL_PREFIX + 'wallet-1', 'garbage')
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual([])
    })

    it('reads no master key when there is no Universal Wallet', async () => {
        const storage = fakeStorage({})
        await putSplit(storage, secretRecord('pera.pinCode', {}), ENTROPY)

        await migration.up(context(storage), utils())

        expect(masterKeyForRead).not.toHaveBeenCalled()
    })

    it('defers to the next launch, untouched, when the master key cannot be read', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)
        const before = storage.entries()
        masterKeyForRead.mockRejectedValue(new MasterKeyNotFoundError())

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        expect(deferRevisionToNextLaunch).toHaveBeenCalledWith(
            REPAIRS_MODULE_ID,
            migration.id,
        )
    })

    it('rolls back and declines the wallet when the write fails', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)
        const before = storage.entries()
        const set = storage.set.bind(storage)
        storage.set = (key, value) => {
            if (key.startsWith(METADATA_PREFIX) && !(key in before)) {
                throw new Error('MMKV write failed')
            }
            set(key, value)
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual(['wallet-1'])
    })

    it('mints the passkey main key a recovered wallet missed', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)

        await migration.up(
            {
                ...context(storage),
                getPasskeyAnchorSeedIds: async () => new Set(['wallet-1']),
            },
            utils(),
        )

        const [entropyId] = linkedEntropyIds(storage)
        expect(
            metadataOf(storage, passkeyMainKeyId('wallet-1'))?.metadata,
        ).toMatchObject({ parentKeyId: entropyId })
    })

    it('mints the main key on the next launch when it deferred after the relink', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)

        await migration.up(context(storage), utils())
        expect(deferRevisionToNextLaunch).toHaveBeenCalledWith(
            REPAIRS_MODULE_ID,
            migration.id,
        )
        expect(
            metadataOf(storage, passkeyMainKeyId('wallet-1')),
        ).toBeUndefined()

        await migration.up(
            {
                ...context(storage),
                getPasskeyAnchorSeedIds: async () => new Set(['wallet-1']),
            },
            utils(),
        )

        const [entropyId] = linkedEntropyIds(storage)
        expect(
            metadataOf(storage, passkeyMainKeyId('wallet-1'))?.metadata,
        ).toMatchObject({ parentKeyId: entropyId })
    })

    it('is idempotent', async () => {
        const storage = fakeStorage({})
        await putRoot(storage)
        await putEntropyChild(storage, 'unreadable')
        storage.set(MATERIAL_PREFIX + 'unreadable', 'sealed under another key')
        await putSplit(storage, secretRecord('spare', {}), ENTROPY)

        await assertIdempotent({
            migration,
            context: () => context(storage),
            snapshot: ({ storage: store }) =>
                (store as FakeKeychainStorage).entries(),
        })
    })

    it('has a valid manifest and runs last', () => {
        expect(() =>
            validateMigrations(repairsMigrations, REPAIRS_MODULE_ID),
        ).not.toThrow()
        expect(repairsMigrations.find(({ id }) => id === migration.id)).toBe(
            migration,
        )
    })
})
