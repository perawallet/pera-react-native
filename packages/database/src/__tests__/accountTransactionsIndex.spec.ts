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

const TAG = '0030_account_transactions_transaction_index'

const migrationsBefore = (tag: string): MigrationConfig =>
    Object.fromEntries(Object.entries(migrations).filter(([t]) => t < tag))

const LINKS: [string, string, string, string | null, number | null][] = [
    ['ACCT1', 'A', 'algorand/mainnet', '31566704', null],
    ['ACCT2', 'A', 'algorand/mainnet', null, 1700000002],
    ['0xabc', 'C', 'ethereum/mainnet', null, 1700000003],
]

describe('account transaction index', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        db = test.db
        teardown = test.teardown
        await runMigrations(db, migrationsBefore(TAG))
        for (const [address, id, scope, assetId, time] of LINKS) {
            await db.run(
                sql`INSERT INTO account_transactions (account_address, transaction_id, scope, asset_id, round_time) VALUES (${address}, ${id}, ${scope}, ${assetId}, ${time})`,
            )
        }
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
    })

    it('keeps every stored link', async () => {
        expect(
            await db.values<unknown[]>(
                sql.raw('SELECT * FROM account_transactions ORDER BY rowid'),
            ),
        ).toEqual(LINKS)
    })

    // A scan here runs once per cached transaction, so its cost grows with the
    // square of the history.
    it('finds the links of a transaction without scanning them all', async () => {
        const plan = await db.values<unknown[]>(
            sql.raw(`
                EXPLAIN QUERY PLAN DELETE FROM transactions WHERE NOT EXISTS (
                    SELECT 1 FROM account_transactions
                    WHERE account_transactions.transaction_id = transactions.id
                    AND account_transactions.scope = transactions.scope
                )
            `),
        )

        const details = plan.map(row => String(row.at(-1)))
        expect(details).toContainEqual(
            expect.stringMatching(
                /^SEARCH account_transactions USING .*\(transaction_id=\? AND scope=\?\)$/,
            ),
        )
    })
})
