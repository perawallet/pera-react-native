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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatabaseService } from '@perawallet/wallet-extension-platform'
import {
    initializeDatabase,
    getDatabase,
    resetDatabase,
    deleteDatabase,
    discardKeptDatabase,
} from '../database'
import { runMigrations, type MigrationRunResult } from '../migrator'

vi.mock('../migrator', () => ({
    runMigrations: vi.fn(),
}))

vi.mock('../migrations', () => ({
    migrations: [],
}))

const UP_TO_DATE: MigrationRunResult = { applied: 0, recovered: 0 }

describe('deleteDatabase', () => {
    const mockDatabaseService: DatabaseService = {
        open: vi.fn(),
        getDatabase: vi.fn().mockResolvedValue({}),
        close: vi.fn(),
        delete: vi.fn().mockResolvedValue(undefined),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(runMigrations).mockResolvedValue(UP_TO_DATE)
        resetDatabase()
    })

    it('calls databaseService.delete with the database name', async () => {
        await deleteDatabase(mockDatabaseService)

        expect(mockDatabaseService.delete).toHaveBeenCalledWith('pera.db')
    })

    it('resets the internal instance to null', async () => {
        await initializeDatabase(mockDatabaseService)
        expect(() => getDatabase()).not.toThrow()

        await deleteDatabase(mockDatabaseService)

        expect(() => getDatabase()).toThrow(
            'Database not initialized. Call initializeDatabase() during app bootstrap.',
        )
    })

    it('can be re-initialized after deletion', async () => {
        await initializeDatabase(mockDatabaseService)
        await deleteDatabase(mockDatabaseService)
        await initializeDatabase(mockDatabaseService)

        expect(() => getDatabase()).not.toThrow()
        expect(mockDatabaseService.getDatabase).toHaveBeenCalledTimes(2)
    })
})

describe('discardKeptDatabase', () => {
    it('asks the host to discard the kept copies of the database, leaving the live handle', async () => {
        const discardAside = vi.fn().mockResolvedValue(undefined)
        const service: DatabaseService = {
            open: vi.fn(),
            getDatabase: vi.fn().mockResolvedValue({}),
            close: vi.fn(),
            delete: vi.fn(),
            discardAside,
        }
        resetDatabase()
        await initializeDatabase(service)

        await discardKeptDatabase(service)

        expect(discardAside).toHaveBeenCalledExactlyOnceWith('pera.db')
        expect(service.close).not.toHaveBeenCalled()
        expect(() => getDatabase()).not.toThrow()
    })

    it('does nothing on a host that keeps no copies', async () => {
        const service: DatabaseService = {
            open: vi.fn(),
            getDatabase: vi.fn(),
            close: vi.fn(),
            delete: vi.fn(),
        }

        await expect(discardKeptDatabase(service)).resolves.toBeUndefined()
    })
})

describe('initializeDatabase', () => {
    type Deferred = {
        promise: Promise<MigrationRunResult>
        resolve: () => void
        reject: (error: Error) => void
    }

    const createDeferred = (): Deferred => {
        let resolve!: () => void
        let reject!: (error: Error) => void
        const promise = new Promise<MigrationRunResult>((res, rej) => {
            resolve = () => res(UP_TO_DATE)
            reject = rej
        })
        return { promise, resolve, reject }
    }

    const getDatabaseSpy = vi.fn()
    const service: DatabaseService = {
        open: vi.fn(),
        getDatabase: getDatabaseSpy,
        close: vi.fn(),
        delete: vi.fn().mockResolvedValue(undefined),
    }

    const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

    beforeEach(() => {
        vi.mocked(runMigrations).mockReset()
        getDatabaseSpy.mockReset().mockResolvedValue({})
        resetDatabase()
    })

    it('joins a run in progress instead of starting a second migration', async () => {
        const migration = createDeferred()
        vi.mocked(runMigrations).mockReturnValue(migration.promise)

        const first = initializeDatabase(service)
        const second = initializeDatabase(service)
        await flush()
        migration.resolve()

        await expect(Promise.all([first, second])).resolves.toEqual([
            undefined,
            undefined,
        ])
        expect(runMigrations).toHaveBeenCalledTimes(1)
        expect(getDatabaseSpy).toHaveBeenCalledTimes(1)
    })

    it('rejects every concurrent caller with the same error, then starts a new run', async () => {
        const failure = new Error('migration failed')
        const migration = createDeferred()
        vi.mocked(runMigrations).mockReturnValueOnce(migration.promise)

        const first = initializeDatabase(service)
        const second = initializeDatabase(service)
        migration.reject(failure)

        await expect(first).rejects.toBe(failure)
        await expect(second).rejects.toBe(failure)

        vi.mocked(runMigrations).mockResolvedValueOnce(UP_TO_DATE)
        await initializeDatabase(service)
        expect(runMigrations).toHaveBeenCalledTimes(2)
    })

    it('starts a new run once the previous one resolved', async () => {
        vi.mocked(runMigrations).mockResolvedValue(UP_TO_DATE)

        await initializeDatabase(service)
        await initializeDatabase(service)

        expect(runMigrations).toHaveBeenCalledTimes(2)
    })

    it('clears the run when getDatabase throws synchronously', async () => {
        getDatabaseSpy.mockImplementationOnce(() => {
            throw new Error('open failed')
        })
        vi.mocked(runMigrations).mockResolvedValue(UP_TO_DATE)

        await expect(initializeDatabase(service)).rejects.toThrow('open failed')
        await initializeDatabase(service)

        expect(runMigrations).toHaveBeenCalledTimes(1)
    })

    it('queues a joining caller until the upgrade starts', async () => {
        const migration = createDeferred()
        vi.mocked(runMigrations).mockReturnValue(migration.promise)
        const onUpgradeStart = vi.fn()

        const first = initializeDatabase(service)
        const second = initializeDatabase(service, { onUpgradeStart })
        await flush()
        expect(onUpgradeStart).not.toHaveBeenCalled()

        vi.mocked(runMigrations).mock.calls[0][2]?.onUpgradeStart?.()
        expect(onUpgradeStart).toHaveBeenCalledTimes(1)

        migration.resolve()
        await Promise.all([first, second])
    })

    it('notifies a caller that joins after the upgrade started at once', async () => {
        const migration = createDeferred()
        vi.mocked(runMigrations).mockReturnValue(migration.promise)
        const onUpgradeStart = vi.fn()

        const first = initializeDatabase(service)
        await flush()
        vi.mocked(runMigrations).mock.calls[0][2]?.onUpgradeStart?.()
        const second = initializeDatabase(service, { onUpgradeStart })

        expect(onUpgradeStart).toHaveBeenCalledTimes(1)

        migration.resolve()
        await Promise.all([first, second])
    })

    it('starts a fresh run after resetDatabase and keeps the stale run from clearing it', async () => {
        const runA = createDeferred()
        const runB = createDeferred()
        vi.mocked(runMigrations)
            .mockReturnValueOnce(runA.promise)
            .mockReturnValueOnce(runB.promise)

        const a = initializeDatabase(service)
        await flush()
        resetDatabase()
        const b = initializeDatabase(service)
        await flush()
        expect(runMigrations).toHaveBeenCalledTimes(2)

        runA.resolve()
        await a
        const c = initializeDatabase(service)
        await flush()
        expect(runMigrations).toHaveBeenCalledTimes(2)

        runB.resolve()
        await Promise.all([b, c])
    })

    it('starts a fresh run after deleteDatabase', async () => {
        const runA = createDeferred()
        vi.mocked(runMigrations)
            .mockReturnValueOnce(runA.promise)
            .mockResolvedValueOnce(UP_TO_DATE)

        const a = initializeDatabase(service)
        await flush()
        await deleteDatabase(service)
        await initializeDatabase(service)

        expect(runMigrations).toHaveBeenCalledTimes(2)

        runA.resolve()
        await a
    })

    it('publishes the handle only after migrations finish', async () => {
        const migration = createDeferred()
        vi.mocked(runMigrations).mockReturnValue(migration.promise)

        const run = initializeDatabase(service)
        await flush()
        expect(() => getDatabase()).toThrow('Database not initialized')

        migration.resolve()
        await run

        expect(() => getDatabase()).not.toThrow()
    })

    it('never publishes the handle of a run whose migration rejected', async () => {
        vi.mocked(runMigrations).mockRejectedValue(
            new Error('migration failed'),
        )

        await expect(initializeDatabase(service)).rejects.toThrow(
            'migration failed',
        )

        expect(() => getDatabase()).toThrow('Database not initialized')
    })
})
