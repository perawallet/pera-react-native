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

vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) =>
        globalThis.crypto.getRandomValues(new Uint8Array(size)),
}))

const readMasterKey = vi.hoisted(() => vi.fn())

// As preflightGate.spec.ts: the package root loads the native engine, so every
// primitive the migrations use comes from its real dist instead.
vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const dist =
        '../../../node_modules/@algorandfoundation/react-native-keystore/dist'
    const driver = await import(`${dist}/storage/driver.js`)
    const errors = await import(`${dist}/errors.js`)
    const crypto = await import(`${dist}/storage/crypto.js`)
    const state = await import(`${dist}/storage/state.js`)

    return {
        ...(await import('../migrations/__fixtures__/storageFiles'))
            .storageFiles,
        nameInGeneration: (name: string) => name,
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: crypto.sealData,
        openData: crypto.openData,
        decode: state.decode,
        readMasterKey,
        storage: {},
    }
})

import {
    MigrationFailedError,
    WithMigrations,
    memoryLedger,
    type MigrationLedger,
    type MigrationsApi,
    type Revision,
} from '@algorandfoundation/provider-migrations'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import {
    resetSnapshotLaunchNotes,
    setMigrationOutcomeSink,
} from '@perawallet/wallet-core-shared'
import type { KeyData } from '@algorandfoundation/keystore-core'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../migrations/__fixtures__/fakeStorage'
import {
    sealCanary13Record,
    sealData,
} from '../migrations/__fixtures__/keystoreFormats'
import {
    isModuleDeferred,
    resetDeferredRevisions,
    withDeferredRevisions,
} from '../migrations/deferredRevisions'
import {
    KEYSTORE_SNAPSHOT_KEY,
    clearKeystoreSnapshots,
    restoreKeystoreSnapshot,
} from '../migrations/keystoreSnapshot'
import {
    PREFLIGHT_MODULE_ID,
    preflightMigrations,
} from '../migrations/preflight'
import { REPAIRS_MODULE_ID } from '../migrations/repairs'
import { UPSTREAM_KEYSTORE_MODULE_ID } from '../keystoreMigrationModules'
import { peraMigrationNoteStore } from '../migrationsLedger'
import { FREED_SPACE_FILLER_KEY } from '../overwriteFreedSpace'
import { WithPeraKeystorePreflight } from '../withPeraKeystorePreflight'

const MASTER_KEY = new Uint8Array(32).fill(7)
const LATER_MODULE_ID = 'test/later-module'
const MATERIAL_KEY = `${MATERIAL_PREFIX}a`
const METADATA_KEY = `${METADATA_PREFIX}a`

const applied = (id: number): Revision => ({
    id,
    name: `rev-${id}`,
    appliedAt: '2026-01-01T00:00:00.000Z',
})

const body = {
    upstream: vi.fn(),
    repairs: vi.fn(),
    later: vi.fn(),
}

/** One app launch: the real preflight and stand-ins for the modules after it. */
const launch = (storage: FakeKeychainStorage, ledger: MigrationLedger) => {
    const provider = WithMigrations(
        {},
        { migrations: { ledger, autoRun: false } },
    ) as { migrations: MigrationsApi }
    WithPeraKeystorePreflight(provider, {
        keystore: { storage },
        migrations: { ledger },
    })
    provider.migrations.register({
        module: UPSTREAM_KEYSTORE_MODULE_ID,
        context: async () => ({}),
        migrations: [{ id: 1, name: 'stand-in', up: body.upstream }],
    })
    provider.migrations.register({
        module: REPAIRS_MODULE_ID,
        context: async () => ({}),
        migrations: [{ id: 1, name: 'stand-in', up: body.repairs }],
    })
    provider.migrations.register({
        module: LATER_MODULE_ID,
        context: async () => ({}),
        migrations: [{ id: 1, name: 'later', up: body.later }],
    })
    return provider.migrations.run()
}

const preflightDone = {
    [PREFLIGHT_MODULE_ID]: applied(preflightMigrations.at(-1)!.id),
}

const noteEntries = (): Record<string, string> =>
    JSON.parse(peraMigrationNoteStore().getString(KEYSTORE_SNAPSHOT_KEY)!)
        .entries

const metadata = (id: string) =>
    serializeKey({
        id,
        type: 'ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        publicKey: new Uint8Array(32).fill(9),
        metadata: { name: 'public only' },
    } as unknown as KeyData)

const seedKeystore = async () =>
    fakeStorage({
        [MATERIAL_KEY]: await sealData(
            globalThis.crypto.subtle,
            MASTER_KEY,
            'material',
        ),
        [METADATA_KEY]: metadata('a'),
    })

describe('keystore preflight snapshot', () => {
    const sink = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())
        resetDeferredRevisions()
        resetSnapshotLaunchNotes()
        clearKeystoreSnapshots()
        setMigrationOutcomeSink(sink)
        sink.mockClear()
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    it('holds the original bytes before a revision rewrites them, and can restore them after a kill', async () => {
        const storage = await seedKeystore()
        const original = storage.getString(MATERIAL_KEY)
        let heldBeforeWrite: Record<string, string> = {}
        body.upstream.mockImplementationOnce(() => {
            heldBeforeWrite = noteEntries()
            storage.set(MATERIAL_KEY, 'half-rewritten')
            throw new Error('killed')
        })

        const failure = await launch(
            storage,
            withDeferredRevisions(memoryLedger(preflightDone)),
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(MigrationFailedError)
        expect(heldBeforeWrite[MATERIAL_KEY]).toBe(original)
        expect(storage.getString(MATERIAL_KEY)).toBe('half-rewritten')
        const restored = restoreKeystoreSnapshot({ keystore: storage })
        expect(restored.status).toBe('read')
        expect(storage.getString(MATERIAL_KEY)).toBe(original)
    })

    it('copies a flat record before preflight rewrites it', async () => {
        const record = {
            id: 'derived-1',
            type: 'hd-derived-ed25519',
            algorithm: 'EdDSA',
            extractable: false,
            privateKey: new Uint8Array(32).fill(1),
            publicKey: new Uint8Array(32).fill(4),
            metadata: {
                parentKeyId: 'root-1',
                rootKey: {
                    id: 'root-1',
                    type: 'hd-root-key',
                    privateKey: new Uint8Array(64).fill(11),
                },
            },
        }
        const sealed = await sealCanary13Record(
            globalThis.crypto.subtle,
            MASTER_KEY,
            record,
        )
        const storage = fakeStorage({ [record.id]: sealed })

        await launch(storage, withDeferredRevisions(memoryLedger()))

        expect(storage.getString(record.id)).not.toBe(sealed)
        expect(noteEntries()[record.id]).toBe(sealed)
    })

    describe('when the copy cannot be written', () => {
        const failNoteWrites = () =>
            vi.spyOn(peraMigrationNoteStore(), 'set').mockImplementation(() => {
                throw new Error('disk full')
            })

        it('runs no keystore revision, defers each pending module and still runs later modules', async () => {
            const storage = await seedKeystore()
            const ledger = withDeferredRevisions(
                memoryLedger({
                    ...preflightDone,
                    [UPSTREAM_KEYSTORE_MODULE_ID]: applied(0),
                }),
            )
            const before = await ledger.read()
            failNoteWrites()

            await launch(storage, ledger)

            expect(body.upstream).not.toHaveBeenCalled()
            expect(body.repairs).not.toHaveBeenCalled()
            expect(isModuleDeferred(UPSTREAM_KEYSTORE_MODULE_ID)).toBe(true)
            expect(isModuleDeferred(REPAIRS_MODULE_ID)).toBe(true)
            expect(body.later).toHaveBeenCalledOnce()
            const after = await ledger.read()
            expect(after[UPSTREAM_KEYSTORE_MODULE_ID]).toEqual(
                before[UPSTREAM_KEYSTORE_MODULE_ID],
            )
            expect(after[REPAIRS_MODULE_ID]).toBeUndefined()
            expect(after[LATER_MODULE_ID]?.id).toBe(1)
            expect(sink.mock.calls.map(([event]) => event)).toEqual([
                {
                    mechanism: 'keystore',
                    migrationId: 'keystore-snapshot',
                    operation: 'snapshot',
                    outcome: 'deferred',
                    reason: 'write-failed',
                },
                {
                    mechanism: 'keystore',
                    migrationId: 'keystore-core/1',
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'write-failed',
                },
                {
                    mechanism: 'keystore',
                    migrationId: 'keystore-repairs/1',
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'write-failed',
                },
            ])
        })

        it("leaves the keystore as it was and defers preflight's own revisions", async () => {
            const storage = await seedKeystore()
            const before = storage.entries()
            failNoteWrites()

            await launch(storage, withDeferredRevisions(memoryLedger()))

            expect(isModuleDeferred(PREFLIGHT_MODULE_ID)).toBe(true)
            expect(storage.entries()).toEqual(before)
            expect(body.upstream).not.toHaveBeenCalled()
        })
    })

    it('takes no snapshot when no keystore revision is pending', async () => {
        const storage = await seedKeystore()
        const ledger = withDeferredRevisions(
            memoryLedger({
                ...preflightDone,
                [UPSTREAM_KEYSTORE_MODULE_ID]: applied(1),
                [REPAIRS_MODULE_ID]: applied(1),
            }),
        )

        await launch(storage, ledger)

        expect(
            peraMigrationNoteStore().getString(KEYSTORE_SNAPSHOT_KEY),
        ).toBeUndefined()
        expect(body.upstream).not.toHaveBeenCalled()
    })

    it('empties a store that holds only a leftover filler, with no revision pending', async () => {
        const storage = fakeStorage({ [FREED_SPACE_FILLER_KEY]: '000' })
        const ledger = withDeferredRevisions(
            memoryLedger({
                ...preflightDone,
                [UPSTREAM_KEYSTORE_MODULE_ID]: applied(1),
                [REPAIRS_MODULE_ID]: applied(1),
            }),
        )

        await launch(storage, ledger)

        expect(storage.getAllKeys()).toEqual([])
    })

    it('runs every revision without a snapshot on an empty keystore', async () => {
        const ledger = withDeferredRevisions(memoryLedger())

        await launch(fakeStorage(), ledger)

        expect(body.upstream).toHaveBeenCalledOnce()
        expect(body.repairs).toHaveBeenCalledOnce()
        expect(
            peraMigrationNoteStore().getString(KEYSTORE_SNAPSHOT_KEY),
        ).toBeUndefined()
        expect(isModuleDeferred(UPSTREAM_KEYSTORE_MODULE_ID)).toBe(false)
    })
})
