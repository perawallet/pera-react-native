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

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Query = {
    rows?: unknown[][]
    prepareError?: Error
    runError?: Error
    readError?: Error
    finalizeError?: Error
}

const fake = vi.hoisted(() => {
    const queries = new Map<string, Query>()
    const statements: NativeStatement[] = []

    // Like the native object, it throws on any call made after finalize or
    // release, apart from release itself.
    class NativeStatement {
        query: Query = {}
        calls: string[] = []
        releaseCount = 0
        private cursor = 0
        private isDone = false

        constructor() {
            statements.push(this)
        }

        private assertUsable() {
            if (this.isDone) {
                throw new Error('statement used after finalize or release')
            }
        }

        async prepare(source: string) {
            this.assertUsable()
            this.query = queries.get(source) ?? {}
            this.calls.push('prepare')
            if (this.query.prepareError) throw this.query.prepareError
        }

        async runAsync() {
            this.assertUsable()
            this.calls.push('run')
            if (this.query.runError) throw this.query.runError
            this.cursor = 1
            return {
                lastInsertRowId: 7,
                changes: 1,
                firstRowValues: this.query.rows?.[0] ?? [],
            }
        }

        async getColumnNamesAsync() {
            this.assertUsable()
            return ['id', 'name']
        }

        async stepAsync() {
            this.assertUsable()
            if (this.query.readError) throw this.query.readError
            return this.query.rows?.[this.cursor++] ?? null
        }

        async getAllAsync() {
            this.assertUsable()
            if (this.query.readError) throw this.query.readError
            return this.query.rows?.slice(this.cursor) ?? []
        }

        async finalizeAsync() {
            this.assertUsable()
            this.isDone = true
            this.calls.push('finalize')
            if (this.query.finalizeError) throw this.query.finalizeError
        }

        release() {
            this.isDone = true
            this.releaseCount += 1
            this.calls.push('release')
        }
    }

    class NativeDatabase {
        async initAsync() {}
        async prepareAsync(statement: NativeStatement, source: string) {
            await statement.prepare(source)
        }
    }

    return {
        queries,
        statements,
        module: {
            defaultDatabaseDirectory: '/databases',
            ensureDatabasePathExistsAsync: async () => {},
            NativeDatabase,
            NativeStatement,
        },
    }
})

vi.mock('expo', () => ({ requireNativeModule: () => fake.module }))

// The package index loads expo-asset and `exports` blocks the deep specifier,
// so the patched file is imported by path.
import {
    openDatabaseAsync,
    type SQLiteDatabase,
} from '../../../node_modules/expo-sqlite/build/SQLiteDatabase.js'

const SQL = 'SELECT id, name FROM accounts'
const ROWS = [
    [1, 'first'],
    [2, 'second'],
]
const OBJECTS = [
    { id: 1, name: 'first' },
    { id: 2, name: 'second' },
]

const drain = async (rows: AsyncIterable<unknown>) => {
    const read: unknown[] = []
    for await (const row of rows) read.push(row)
    return read
}

const HELPERS: [string, (db: SQLiteDatabase) => Promise<unknown>][] = [
    ['runAsync', db => db.runAsync(SQL)],
    ['getFirstAsync', db => db.getFirstAsync(SQL)],
    ['getAllAsync', db => db.getAllAsync(SQL)],
    ['getEachAsync', db => drain(db.getEachAsync(SQL))],
]

// A new connection stays out of the dev tools registry, which reads `__DEV__`.
const openDatabase = () =>
    openDatabaseAsync('pera.db', { useNewConnection: true })

const onlyStatement = () => {
    expect(fake.statements).toHaveLength(1)
    return fake.statements[0]
}

describe('expo-sqlite statement release patch', () => {
    let db: SQLiteDatabase

    beforeEach(async () => {
        fake.queries.clear()
        fake.statements.length = 0
        fake.queries.set(SQL, { rows: ROWS })
        db = await openDatabase()
    })

    describe.each(HELPERS)('%s', (_name, run) => {
        it('releases the statement once, after finalizing it', async () => {
            await run(db)

            const statement = onlyStatement()
            expect(statement.calls).toEqual([
                'prepare',
                'run',
                'finalize',
                'release',
            ])
            expect(statement.releaseCount).toBe(1)
        })

        it('releases the statement when prepare fails', async () => {
            const prepareError = new Error('no such table')
            fake.queries.set(SQL, { prepareError })

            await expect(run(db)).rejects.toBe(prepareError)

            expect(onlyStatement().calls).toEqual(['prepare', 'release'])
        })

        it('releases the statement when execution fails', async () => {
            const runError = new Error('constraint failed')
            fake.queries.set(SQL, { runError })

            await expect(run(db)).rejects.toBe(runError)

            expect(onlyStatement().calls).toEqual([
                'prepare',
                'run',
                'finalize',
                'release',
            ])
        })

        it('releases the statement and reports a failed finalize', async () => {
            const finalizeError = new Error('disk I/O error')
            fake.queries.set(SQL, { rows: ROWS, finalizeError })

            await expect(run(db)).rejects.toBe(finalizeError)

            expect(onlyStatement().releaseCount).toBe(1)
        })

        it('keeps the execution error when finalize fails too', async () => {
            const runError = new Error('constraint failed')
            const finalizeError = new Error('constraint failed again')
            fake.queries.set(SQL, { runError, finalizeError })

            await expect(run(db)).rejects.toBe(runError)

            expect(onlyStatement().releaseCount).toBe(1)
        })
    })

    it('returns the rows as keyed objects and releases each statement', async () => {
        await expect(db.getAllAsync(SQL)).resolves.toEqual(OBJECTS)
        await expect(db.getFirstAsync(SQL)).resolves.toEqual(OBJECTS[0])
        await expect(drain(db.getEachAsync(SQL))).resolves.toEqual(OBJECTS)
        await expect(db.runAsync(SQL)).resolves.toEqual(
            expect.objectContaining({ lastInsertRowId: 7, changes: 1 }),
        )

        expect(fake.statements.map(s => s.releaseCount)).toEqual([1, 1, 1, 1])
    })

    it('releases the statement of a query with no rows', async () => {
        fake.queries.set(SQL, { rows: [] })

        await expect(db.getAllAsync(SQL)).resolves.toEqual([])
        await expect(db.getFirstAsync(SQL)).resolves.toBeNull()

        expect(fake.statements.map(s => s.releaseCount)).toEqual([1, 1])
    })

    // SQLite reports a failed step again when the statement is finalized.
    it.each(HELPERS.filter(([name]) => /getAll|getEach/.test(name)))(
        '%s keeps a read error raised after the first row',
        async (_name, run) => {
            const readError = new Error('database disk image is malformed')
            const finalizeError = new Error('malformed again')
            fake.queries.set(SQL, { rows: ROWS, readError, finalizeError })

            await expect(run(db)).rejects.toBe(readError)

            expect(onlyStatement().releaseCount).toBe(1)
        },
    )

    it('releases the statement when getEachAsync stops early', async () => {
        for await (const row of db.getEachAsync(SQL)) {
            expect(row).toEqual(OBJECTS[0])
            break
        }

        expect(onlyStatement().calls).toEqual([
            'prepare',
            'run',
            'finalize',
            'release',
        ])
    })

    it("keeps the loop body's error when finalize fails too", async () => {
        const consumerError = new Error('consumer failed')
        const finalizeError = new Error('disk I/O error')
        fake.queries.set(SQL, { rows: ROWS, finalizeError })

        const consume = async () => {
            for await (const _row of db.getEachAsync(SQL)) throw consumerError
        }

        await expect(consume()).rejects.toBe(consumerError)
        expect(onlyStatement().releaseCount).toBe(1)
    })

    it('releases only its own statement when two queries overlap', async () => {
        const otherSql = 'SELECT id, name FROM assets'
        fake.queries.set(otherSql, { rows: [[3, 'third']] })

        const results = await Promise.all([
            db.getAllAsync(SQL),
            db.getAllAsync(otherSql),
        ])

        expect(results).toEqual([OBJECTS, [{ id: 3, name: 'third' }]])
        expect(fake.statements.map(s => s.releaseCount)).toEqual([1, 1])
    })

    it('never releases a statement the caller prepared', async () => {
        const kept = await db.prepareAsync(SQL)
        const keptNative = onlyStatement()

        await kept.executeAsync()
        await kept.executeAsync()
        await db.getAllAsync(SQL)
        expect(keptNative.releaseCount).toBe(0)

        await kept.finalizeAsync()
        expect(keptNative.releaseCount).toBe(0)
    })
})
