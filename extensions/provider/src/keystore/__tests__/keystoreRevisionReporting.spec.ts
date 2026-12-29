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

vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const dist =
        '../../../node_modules/@algorandfoundation/react-native-keystore/dist'
    const driver = await import(`${dist}/storage/driver.js`)
    const errors = await import(`${dist}/errors.js`)
    const formats = await import('../migrations/__fixtures__/keystoreFormats')

    return {
        ...(await import('../migrations/__fixtures__/storageFiles'))
            .storageFiles,
        nameInGeneration: (name: string) => name,
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: formats.sealData,
        openData: formats.openData,
        decode: formats.decode,
        readMasterKey,
        storage: {},
    }
})

import {
    WithMigrations,
    memoryLedger,
    type MigrationLedger,
    type MigrationsApi,
} from '@algorandfoundation/provider-migrations'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
} from '@algorandfoundation/react-native-keystore'
import {
    resetSnapshotLaunchNotes,
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../migrations/__fixtures__/fakeStorage'
import { sealCanary13Record } from '../migrations/__fixtures__/keystoreFormats'
import {
    resetDeferredRevisions,
    withDeferredRevisions,
} from '../migrations/deferredRevisions'
import { createDeclinedRegister } from '../migrations/declined'
import { clearKeystoreSnapshots } from '../migrations/keystoreSnapshot'
import {
    PREFLIGHT_MODULE_ID,
    preflightMigrations,
} from '../migrations/preflight'
import { REPAIRS_MODULE_ID, repairsMigrations } from '../migrations/repairs'
import { UPSTREAM_KEYSTORE_MODULE_ID } from '../keystoreMigrationModules'
import { peraMigrationNoteStore } from '../migrationsLedger'
import { WithPeraKeystorePreflight } from '../withPeraKeystorePreflight'
import { WithPeraKeystoreRepairs } from '../withPeraKeystoreRepairs'

const MASTER_KEY = new Uint8Array(32).fill(7)
const SECRET_ID = 'pera.pinCode'
const SECRET = new Uint8Array(16).fill(8)
const KEYCHAIN_MESSAGE = 'raw keychain message'
const LAST_REPAIR = repairsMigrations.at(-1)!.id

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
        migrations: [{ id: 1, name: 'stand-in', up: async () => {} }],
    })
    WithPeraKeystoreRepairs(provider, { keystore: { storage } })
    return provider.migrations.run()
}

const strandedPin = async () =>
    fakeStorage({
        [SECRET_ID]: await sealCanary13Record(
            globalThis.crypto.subtle,
            MASTER_KEY,
            {
                id: SECRET_ID,
                type: 'secret-key',
                name: 'Secret',
                algorithm: 'raw',
                format: 'raw',
                extractable: true,
                keyUsages: [],
                privateKey: SECRET,
                metadata: {},
            },
        ),
    })

describe('keystore revision reporting', () => {
    let events: MigrationOutcomeEvent[]
    let base: MigrationLedger

    const relaunch = (storage: FakeKeychainStorage) => {
        resetDeferredRevisions()
        resetSnapshotLaunchNotes()
        return launch(storage, withDeferredRevisions(base))
    }

    const repairRuns = () =>
        events.filter(
            ({ migrationId, operation }) =>
                operation === 'run' &&
                migrationId.startsWith('keystore-repairs/'),
        )

    beforeEach(() => {
        events = []
        base = memoryLedger({
            [PREFLIGHT_MODULE_ID]: {
                id: preflightMigrations.at(-1)!.id,
                name: 'done',
                appliedAt: '2026-01-01T00:00:00.000Z',
            },
        })
        clearKeystoreSnapshots()
        resetDeferredRevisions()
        resetSnapshotLaunchNotes()
        setMigrationOutcomeSink(event => events.push(event))
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    it('reports a locked boot as deferred, recovers on the next unlocked boot, and never reports ids or error text', async () => {
        const storage = await strandedPin()
        readMasterKey.mockRejectedValue(
            Object.assign(new Error(KEYCHAIN_MESSAGE), { code: '-25308' }),
        )

        await relaunch(storage)

        expect(storage.getString(SECRET_ID)).toBeDefined()
        expect(repairRuns().length).toBeGreaterThan(0)
        expect(
            repairRuns()
                .filter(({ outcome }) => outcome === 'deferred')
                .map(({ migrationId, reason }) => [migrationId, reason]),
        ).toEqual([
            ['keystore-repairs/6', 'locked'],
            ['keystore-repairs/9', 'locked'],
        ])
        expect(repairRuns().some(({ outcome }) => outcome === 'applied')).toBe(
            false,
        )
        expect((await base.read())[REPAIRS_MODULE_ID]?.id).toBe(5)
        const register = createDeclinedRegister(peraMigrationNoteStore())
        expect(register.read(REPAIRS_MODULE_ID)).toEqual([])
        expect(register.read(PREFLIGHT_MODULE_ID)).toEqual([])

        events.length = 0
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())

        await relaunch(storage)

        expect(storage.getString(SECRET_ID)).toBeUndefined()
        expect(storage.getString(METADATA_PREFIX + SECRET_ID)).toBeDefined()
        expect(storage.getString(MATERIAL_PREFIX + SECRET_ID)).toBeDefined()
        expect((await base.read())[REPAIRS_MODULE_ID]?.id).toBe(LAST_REPAIR)
        const last = repairRuns().find(
            ({ migrationId }) =>
                migrationId === `keystore-repairs/${LAST_REPAIR}`,
        )
        expect(last).toMatchObject({
            mechanism: 'keystore',
            operation: 'run',
            outcome: 'applied',
            counts: { changed: 1 },
        })

        const everything = JSON.stringify(events)
        expect(everything).not.toContain(SECRET_ID)
        expect(everything).not.toContain(KEYCHAIN_MESSAGE)
        expect(everything).not.toContain('pinCode')
    })

    it('reports each flat record preflight cannot open as deferred and undecryptable, without naming it', async () => {
        const foreignId = 'foreign-record-id'
        const storage = fakeStorage({
            [foreignId]: await sealCanary13Record(
                globalThis.crypto.subtle,
                new Uint8Array(32).fill(1),
                { id: foreignId, type: 'secret-key', privateKey: SECRET },
            ),
        })
        base = memoryLedger()
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())

        await relaunch(storage)

        const undecryptable = events.filter(
            ({ migrationId, outcome, reason }) =>
                migrationId.startsWith('keystore-preflight/') &&
                outcome === 'deferred' &&
                reason === 'undecryptable',
        )
        // 0002 and 0004 each open every flat candidate, so one foreign record
        // counts once per revision that tried it.
        expect(undecryptable).toHaveLength(2)
        expect(JSON.stringify(events)).not.toContain(foreignId)
        expect(storage.getString(foreignId)).toBeDefined()
    })

    it('writes nothing through repairs 8 and 9 when no snapshot could be taken', async () => {
        const storage = await strandedPin()
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())
        const before = storage.entries()
        vi.spyOn(peraMigrationNoteStore(), 'set').mockImplementation(() => {
            throw new Error('disk full')
        })

        await relaunch(storage)

        expect(storage.entries()).toEqual(before)
        expect((await base.read())[REPAIRS_MODULE_ID]).toBeUndefined()
    })

    it('reports one run per revision, not one per storage call', async () => {
        const storage = await strandedPin()
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())

        await relaunch(storage)

        const ids = repairRuns().map(({ migrationId }) => migrationId)
        expect(new Set(ids).size).toBe(ids.length)
    })
})
