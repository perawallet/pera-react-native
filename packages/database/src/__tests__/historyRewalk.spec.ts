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

const TAG = '0029_rewalk_algorand_history'

const migrationsBefore = (tag: string): MigrationConfig =>
    Object.fromEntries(Object.entries(migrations).filter(([t]) => t < tag))

const links = (db: Database) =>
    db.values<unknown[]>(
        sql.raw(
            'SELECT transaction_id, scope, asset_id, round_time FROM account_transactions ORDER BY transaction_id',
        ),
    )

describe('algorand history re-walk', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        db = test.db
        teardown = test.teardown
        await runMigrations(db, migrationsBefore(TAG))
        await db.run(sql`
            INSERT INTO account_transactions (account_address, transaction_id, scope, asset_id, round_time)
            VALUES ('ACCT1', 'A', 'algorand/mainnet', '31566704', 1700000001),
                   ('ACCT1', 'B', 'algorand/testnet', NULL, 1700000002),
                   ('0xabc', 'C', 'ethereum/mainnet', NULL, 1700000003)
        `)
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
    })

    it('clears the time of every Algorand link, keeping the links and other chains', async () => {
        expect(await links(db)).toEqual([
            ['A', 'algorand/mainnet', '31566704', null],
            ['B', 'algorand/testnet', null, null],
            ['C', 'ethereum/mainnet', null, 1700000003],
        ])
    })

    it('keeps a time synced after the upgrade across a restart', async () => {
        await db.run(
            sql`UPDATE account_transactions SET round_time = 1700000004 WHERE transaction_id = 'A'`,
        )

        await runMigrations(db, migrations)

        expect((await links(db))[0]).toEqual([
            'A',
            'algorand/mainnet',
            '31566704',
            1700000004,
        ])
    })
})
