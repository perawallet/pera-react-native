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
import { sql } from 'drizzle-orm'
import type {
    Database,
    DatabaseService,
} from '@perawallet/wallet-extension-platform'
import {
    deleteDatabase,
    getDatabase,
    initializeDatabase,
    resetDatabase,
} from '../database'
import { runMigrations } from '../migrator'
import { migrations } from '../migrations'
import { createTestDatabase } from '../test-utils'

const countAppliedMigrations = async (db: Database): Promise<number> => {
    const rows = await db.values<[number]>(
        sql`SELECT COUNT(*) FROM __drizzle_migrations`,
    )
    return rows[0][0]
}

describe('initializeDatabase with a second caller mid-migration', () => {
    let db: Database
    let teardown: () => void
    let service: DatabaseService

    beforeEach(() => {
        const testDatabase = createTestDatabase()
        db = testDatabase.db
        teardown = testDatabase.teardown
        service = {
            open: vi.fn(),
            getDatabase: vi.fn().mockResolvedValue(db),
            close: vi.fn(),
            delete: vi.fn(),
        }
    })

    afterEach(() => {
        resetDatabase()
        teardown()
    })

    it('applies every migration once when a second initialization starts while the first is still migrating', async () => {
        await Promise.all([
            initializeDatabase(service),
            initializeDatabase(service),
        ])

        expect(await countAppliedMigrations(db)).toBe(
            Object.keys(migrations).length,
        )
        expect(service.getDatabase).toHaveBeenCalledTimes(1)
    })

    it('lets both callers through an upgrade and tells each one it started', async () => {
        const tags = Object.keys(migrations).sort()
        const earlier = Object.fromEntries(
            tags.slice(0, -1).map(tag => [tag, migrations[tag]]),
        )
        await runMigrations(db, earlier)
        const onUpgradeStartA = vi.fn()
        const onUpgradeStartB = vi.fn()

        await Promise.all([
            initializeDatabase(service, { onUpgradeStart: onUpgradeStartA }),
            initializeDatabase(service, { onUpgradeStart: onUpgradeStartB }),
        ])

        expect(onUpgradeStartA).toHaveBeenCalledTimes(1)
        expect(onUpgradeStartB).toHaveBeenCalledTimes(1)
        expect(await countAppliedMigrations(db)).toBe(tags.length)
    })

    it('starts a fresh run after a reset and lets the orphaned one neither install its handle nor migrate', async () => {
        let releaseFirstOpen: (value: Database) => void = () => {}
        vi.mocked(service.getDatabase).mockImplementationOnce(
            () =>
                new Promise<Database>(resolve => {
                    releaseFirstOpen = resolve
                }),
        )
        const orphaned = initializeDatabase(service)

        resetDatabase()
        releaseFirstOpen(db)
        await orphaned

        expect(() => getDatabase()).toThrow('Database not initialized')
        expect(await countAppliedMigrations(db).catch(() => 0)).toBe(0)

        await initializeDatabase(service)

        expect(service.getDatabase).toHaveBeenCalledTimes(2)
        expect(getDatabase()).toBe(db)
        expect(await countAppliedMigrations(db)).toBe(
            Object.keys(migrations).length,
        )
    })

    it('starts a fresh run for a call made while the file is being deleted', async () => {
        let releaseFirstOpen: (value: Database) => void = () => {}
        vi.mocked(service.getDatabase).mockImplementationOnce(
            () =>
                new Promise<Database>(resolve => {
                    releaseFirstOpen = resolve
                }),
        )
        let finishDelete: () => void = () => {}
        vi.mocked(service.delete).mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    finishDelete = resolve
                }),
        )
        const orphaned = initializeDatabase(service)
        const deleting = deleteDatabase(service)

        const next = initializeDatabase(service)
        releaseFirstOpen(db)
        finishDelete()
        await Promise.all([orphaned, deleting, next])

        expect(service.getDatabase).toHaveBeenCalledTimes(2)
        expect(getDatabase()).toBe(db)
    })
})
