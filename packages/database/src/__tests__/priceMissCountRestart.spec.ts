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

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { runMigrations, type MigrationConfig } from '../migrator'
import { migrations } from '../migrations'
import { createTestDatabase } from '../test-utils'
import type { Database } from '../database'

const TAG = '0031_restart_price_miss_count'

const migrationsBefore = (tag: string): MigrationConfig =>
    Object.fromEntries(Object.entries(migrations).filter(([t]) => t < tag))

const misses = (db: Database) =>
    db.values<unknown[]>(
        sql.raw(
            'SELECT asset_id, scope, attempted_at FROM asset_price_misses ORDER BY asset_id, scope',
        ),
    )

describe('price miss count restart', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        db = test.db
        teardown = test.teardown
        await runMigrations(db, migrationsBefore(TAG))
        await db.run(sql`
            INSERT INTO asset_prices (asset_id, scope, usd_price, updated_at)
            VALUES ('123', 'algorand/mainnet', '2', 1)
        `)
        await db.run(sql`
            INSERT INTO asset_price_misses (asset_id, scope, attempted_at)
            VALUES ('123', 'algorand/mainnet', 1),
                   ('123', 'algorand/testnet', 2),
                   ('456', 'algorand/mainnet', 3)
        `)
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
    })

    it('drops a miss stored beside a price on the same network, and keeps every other', async () => {
        expect(await misses(db)).toEqual([
            ['123', 'algorand/testnet', 2],
            ['456', 'algorand/mainnet', 3],
        ])
    })

    it('keeps a miss recorded after the upgrade across a restart', async () => {
        await db.run(sql`
            INSERT INTO asset_price_misses (asset_id, scope, attempted_at)
            VALUES ('123', 'algorand/mainnet', 4)
        `)

        await runMigrations(db, migrations)

        expect(await misses(db)).toContainEqual(['123', 'algorand/mainnet', 4])
    })
})
