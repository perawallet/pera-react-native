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
import { decode, sealData, openData } from '../../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../../declined'
import { resetDeferredRevisions } from '../../deferredRevisions'
import { REPAIRS_MODULE_ID } from '../../moduleIds'
import { REPAIRS_SUPERVISION, superviseRevision } from '../../supervision'
import { passkeyMainKeyId } from '../../../passkeyMainKey'
import { migration } from '../0008-rerun-early-repairs'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle
const SEED = new Uint8Array(32).fill(9)
const PUBLIC_KEY = new Uint8Array(32).fill(3)
const LIBSODIUM = new Uint8Array([...SEED, ...PUBLIC_KEY])
const CREDENTIAL_KEY = new Uint8Array(32).fill(5)
const ENTROPY = new Uint8Array(16).fill(4)

let noteStore: Record<string, string>
let masterKeyForRead: ReturnType<typeof vi.fn>
let anchors: ReadonlySet<string>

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

const context = (
    storage: FakeKeychainStorage,
    platform: PeraMigrationContext['platform'] = 'ios',
): PeraMigrationContext => ({
    storage,
    subtle,
    masterKeyForRead: masterKeyForRead as () => Promise<Uint8Array>,
    declined: register(),
    getPasskeyAnchorSeedIds: async () => anchors,
    platform,
})

const putRecord = (
    storage: FakeKeychainStorage,
    id: string,
    record: Record<string, unknown>,
) =>
    storage.set(
        METADATA_PREFIX + id,
        serializeKey({ id, ...record } as unknown as Parameters<
            typeof serializeKey
        >[0]),
    )

const putMaterial = async (
    storage: FakeKeychainStorage,
    id: string,
    bytes: Uint8Array,
) =>
    storage.set(
        MATERIAL_PREFIX + id,
        await sealData(subtle, MASTER_KEY, base64.encode(bytes)),
    )

/** The store a boot with a locked Keychain leaves behind, with every id in the note. */
const lockedBootStore = async () => {
    const storage = fakeStorage({})

    putRecord(storage, 'ed-1', {
        type: 'ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        keyUsages: ['sign'],
        publicKey: PUBLIC_KEY,
        metadata: {},
    })
    await putMaterial(storage, 'ed-1', LIBSODIUM)

    putRecord(storage, 'cred-1', {
        type: 'hd-derived-p256',
        algorithm: 'P256',
        extractable: false,
        keyUsages: ['sign'],
        publicKey: new Uint8Array(32).fill(2),
        metadata: { origin: 'https://example.com', userHandle: 'user-1' },
    })
    await putMaterial(storage, 'cred-1', CREDENTIAL_KEY)

    putRecord(storage, 'root-1', {
        type: 'hd-root-key',
        algorithm: 'raw',
        extractable: true,
        keyUsages: ['deriveKey', 'deriveBits'],
        metadata: { scheme: 'bip39', storage: 'bytes' },
    })
    putRecord(storage, 'entropy-1', {
        type: 'secret-key',
        algorithm: 'raw',
        extractable: false,
        keyUsages: [],
        metadata: { parentKeyId: 'root-1', entropyKey: true, storage: 'bytes' },
    })
    await putMaterial(storage, 'entropy-1', ENTROPY)

    register().record(REPAIRS_MODULE_ID, [
        'ed-1',
        'cred-1',
        'root-1',
        'flat-id',
    ])
    return storage
}

const supervised = (storage: FakeKeychainStorage, platform?: 'android') =>
    superviseRevision(migration, REPAIRS_SUPERVISION)(
        context(storage, platform),
        utils(),
    )

const recordAt = (storage: FakeKeychainStorage, id: string) =>
    decode(storage.getString(METADATA_PREFIX + id)!) as {
        format?: string
        metadata: Record<string, unknown>
    }

describe('0008-rerun-early-repairs', () => {
    let events: MigrationOutcomeEvent[]

    beforeEach(() => {
        resetDeferredRevisions()
        noteStore = {}
        anchors = new Set(['root-1'])
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        events = []
        setMigrationOutcomeSink(event => events.push(event))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    it('recovers the records a locked boot declined, and clears them from the note', async () => {
        const storage = await lockedBootStore()

        const verdict = await supervised(storage)

        expect(verdict.result).toEqual({ outcome: 'applied' })
        expect(recordAt(storage, 'ed-1')).toMatchObject({
            format: 'pkcs8',
            metadata: { signAlgorithm: { name: 'Ed25519' } },
        })
        const sealedFlat = storage.getString('cred-1')
        expect(sealedFlat).toBeDefined()
        const credential = decode(
            await openData(subtle, MASTER_KEY, sealedFlat!),
        ) as { privateKey: Uint8Array }
        expect([...credential.privateKey]).toEqual([...CREDENTIAL_KEY])
        expect(storage.getString(METADATA_PREFIX + 'cred-1')).toBeUndefined()
        expect(storage.getString(MATERIAL_PREFIX + 'cred-1')).toBeUndefined()
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('root-1')),
        ).toBeDefined()
        expect(register().read(REPAIRS_MODULE_ID)).toEqual(['flat-id'])
    })

    it('removes the credential m/ only through the gate', async () => {
        const storage = await lockedBootStore()

        await supervised(storage)

        expect(events).toContainEqual({
            mechanism: 'keystore',
            migrationId: 'keystore-repairs/8',
            operation: 'delete',
            outcome: 'applied',
        })
    })

    it('notes a record that is still declined again', async () => {
        anchors = new Set()
        const storage = await lockedBootStore()

        await supervised(storage)

        expect(register().read(REPAIRS_MODULE_ID).sort()).toEqual([
            'flat-id',
            'root-1',
        ])
    })

    it('keeps every secret and the note on a locked master key', async () => {
        const storage = await lockedBootStore()
        const materialBefore = Object.entries(storage.entries()).filter(
            ([key]) => key.startsWith(MATERIAL_PREFIX),
        )
        masterKeyForRead.mockRejectedValue(
            Object.assign(new Error('locked'), { code: '-25308' }),
        )

        const verdict = await supervised(storage)

        expect(verdict.result).toEqual({
            outcome: 'deferred',
            reason: 'locked',
        })
        expect(
            Object.entries(storage.entries()).filter(([key]) =>
                key.startsWith(MATERIAL_PREFIX),
            ),
        ).toEqual(materialBefore)
        expect(storage.getString('cred-1')).toBeUndefined()
        expect(register().read(REPAIRS_MODULE_ID).sort()).toEqual([
            'cred-1',
            'ed-1',
            'flat-id',
            'root-1',
        ])
    })

    it('removes nothing on Android, where the split pair is the credential', async () => {
        const storage = await lockedBootStore()

        await supervised(storage, 'android')

        expect(storage.getString(METADATA_PREFIX + 'cred-1')).toBeDefined()
        expect(storage.getString(MATERIAL_PREFIX + 'cred-1')).toBeDefined()
        expect(storage.getString('cred-1')).toBeUndefined()
    })

    it('is idempotent', async () => {
        const storage = await lockedBootStore()

        await assertIdempotent({
            migration,
            context: () => context(storage),
            snapshot: ({ storage: store }) =>
                (store as FakeKeychainStorage).entries(),
        })
    })
})
