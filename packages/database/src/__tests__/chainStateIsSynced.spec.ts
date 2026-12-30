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

const TAG = '0033_account_chain_state_is_synced'

const migrationsBefore = (tag: string): MigrationConfig =>
    Object.fromEntries(Object.entries(migrations).filter(([t]) => t < tag))

describe('account chain state synced flag', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        db = test.db
        teardown = test.teardown
        await runMigrations(db, migrationsBefore(TAG))
        await db.run(sql`
            INSERT INTO account_chain_state
                (account_address, scope, native_balance, chain_data, updated_at)
            VALUES ('A', 'algorand/mainnet', '5', '{"family":"algorand"}', 1),
                   ('A', 'algorand/testnet', '0', '{"family":"algorand"}', 2)
        `)
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
    })

    it('reads every existing row as synced, with its data untouched', async () => {
        const rows = await db.values<unknown[]>(
            sql.raw(
                'SELECT account_address, scope, native_balance, chain_data, updated_at, is_synced FROM account_chain_state ORDER BY scope',
            ),
        )

        expect(rows).toEqual([
            ['A', 'algorand/mainnet', '5', '{"family":"algorand"}', 1, 1],
            ['A', 'algorand/testnet', '0', '{"family":"algorand"}', 2, 1],
        ])
    })
})
