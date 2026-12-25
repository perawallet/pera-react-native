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

import { describe, it, expect, afterEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { eq, sql } from 'drizzle-orm'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createTestDatabase } from '../test-utils'
import { decimalColumn, decimalJsonColumn } from '../columns'
import type { Database } from '../database'

const TestSchema = sqliteTable('test_decimals', {
    id: text('id').primaryKey(),
    amount: decimalColumn('amount').notNull(),
})

const createTable = async (db: Database) => {
    await db.run(
        sql`CREATE TABLE test_decimals (id TEXT PRIMARY KEY, amount TEXT NOT NULL)`,
    )
}

describe('decimalColumn', () => {
    let db: Database
    let teardown: () => void

    afterEach(() => {
        teardown?.()
    })

    it('round-trips a Decimal value through insert and select', async () => {
        const { db: d, teardown: td } = createTestDatabase()
        db = d
        teardown = td
        await createTable(db)

        await db
            .insert(TestSchema)
            .values({ id: '1', amount: new Decimal('123.456') })
            .run()

        const rows = await db
            .select({ amount: TestSchema.amount })
            .from(TestSchema)
            .where(eq(TestSchema.id, '1'))
            .all()

        expect(rows[0].amount).toBeInstanceOf(Decimal)
        expect(rows[0].amount.toString()).toBe('123.456')
    })

    it('preserves precision beyond Number.MAX_SAFE_INTEGER', async () => {
        const { db: d, teardown: td } = createTestDatabase()
        db = d
        teardown = td
        await createTable(db)

        const largeValue = new Decimal('99999999999999999')

        await db
            .insert(TestSchema)
            .values({ id: '1', amount: largeValue })
            .run()

        const rows = await db
            .select({ amount: TestSchema.amount })
            .from(TestSchema)
            .all()

        expect(rows[0].amount.toString()).toBe('99999999999999999')
    })

    it('preserves high decimal precision', async () => {
        const { db: d, teardown: td } = createTestDatabase()
        db = d
        teardown = td
        await createTable(db)

        const preciseValue = new Decimal('1.123456789012345678')

        await db
            .insert(TestSchema)
            .values({ id: '1', amount: preciseValue })
            .run()

        const rows = await db
            .select({ amount: TestSchema.amount })
            .from(TestSchema)
            .all()

        expect(rows[0].amount.toString()).toBe('1.123456789012345678')
    })
})

type JsonPayload = {
    kind: string
    amount?: Decimal
    nested?: { fees: Decimal[]; label: string }
}

const JsonSchema = sqliteTable('test_json', {
    id: text('id').primaryKey(),
    payload: decimalJsonColumn<JsonPayload>('payload').notNull(),
})

describe('decimalJsonColumn', () => {
    let db: Database
    let teardown: () => void

    afterEach(() => {
        teardown?.()
    })

    const setup = async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await db.run(
            sql`CREATE TABLE test_json (id TEXT PRIMARY KEY, payload TEXT NOT NULL)`,
        )
    }

    const readPayload = async () => {
        const rows = await db
            .select({ payload: JsonSchema.payload })
            .from(JsonSchema)
            .where(eq(JsonSchema.id, '1'))
            .all()
        return rows[0].payload
    }

    it('rebuilds Decimals at any depth with full precision', async () => {
        await setup()
        const payload: JsonPayload = {
            kind: 'a',
            amount: new Decimal('18446744073709551615.000000000001'),
            nested: {
                fees: [new Decimal('0.001'), new Decimal(0)],
                label: 'x',
            },
        }

        await db.insert(JsonSchema).values({ id: '1', payload }).run()
        const read = await readPayload()

        expect(read).toEqual(payload)
        expect(read.amount).toBeInstanceOf(Decimal)
        expect(read.nested?.fees[0]).toBeInstanceOf(Decimal)
    })

    it('leaves numeric-looking strings as strings', async () => {
        await setup()

        await db
            .insert(JsonSchema)
            .values({ id: '1', payload: { kind: '100' } })
            .run()

        expect(await readPayload()).toEqual({ kind: '100' })
    })

    it('stores each Decimal under a tag rather than as a bare string', async () => {
        await setup()

        await db
            .insert(JsonSchema)
            .values({ id: '1', payload: { kind: 'a', amount: new Decimal(5) } })
            .run()
        const [[raw]] = await db.values<[string]>(
            sql`SELECT payload FROM test_json`,
        )

        expect(JSON.parse(raw)).toEqual({
            kind: 'a',
            amount: { $decimal: '5' },
        })
    })
})
