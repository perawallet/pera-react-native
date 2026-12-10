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
import { sql } from 'drizzle-orm'
import { readSalvage, restoreSalvage } from '../salvage'
import { classifyDatabaseError } from '../errors'
import { createTestDatabase } from '../test-utils'

describe('salvage', () => {
    let teardowns: Array<() => void> = []

    afterEach(() => {
        for (const teardown of teardowns) teardown()
        teardowns = []
    })

    const open = (options?: Parameters<typeof createTestDatabase>[0]) => {
        const { db, teardown } = createTestDatabase(options)
        teardowns.push(teardown)
        return db
    }

    it('leaves out a table the source does not have', async () => {
        const source = open()
        await source.run(sql`CREATE TABLE present (id TEXT)`)
        await source.run(sql`INSERT INTO present (id) VALUES ('a')`)

        const salvaged = await readSalvage(source, ['present', 'absent'])

        expect(salvaged.map(entry => entry.table)).toEqual(['present'])
        expect(salvaged[0].rows).toEqual([['a']])
    })

    it('copies by the columns both schemas share', async () => {
        const source = open()
        await source.run(
            sql`CREATE TABLE t (id TEXT, old_only TEXT, kept TEXT)`,
        )
        await source.run(
            sql`INSERT INTO t (id, old_only, kept) VALUES ('1', 'x', 'k')`,
        )
        const target = open()
        await target.run(
            sql`CREATE TABLE t (id TEXT, kept TEXT, added TEXT DEFAULT NULL)`,
        )

        const salvaged = await readSalvage(source, ['t'])
        const counts = await restoreSalvage(target, salvaged)

        expect(counts).toEqual({ read: 1, restored: 1, dropped: 0 })
        expect(await target.values(sql`SELECT id, kept, added FROM t`)).toEqual(
            [['1', 'k', null]],
        )
    })

    it('drops and counts a conflicting row while the rest of its chunk lands', async () => {
        const source = open()
        await source.run(sql`CREATE TABLE t (id TEXT)`)
        await source.run(sql`INSERT INTO t (id) VALUES ('a'), ('a'), ('b')`)
        const target = open()
        await target.run(sql`CREATE TABLE t (id TEXT PRIMARY KEY)`)

        const counts = await restoreSalvage(
            target,
            await readSalvage(source, ['t']),
        )

        expect(counts).toEqual({ read: 3, restored: 2, dropped: 1 })
        expect(await target.values(sql`SELECT id FROM t ORDER BY id`)).toEqual([
            ['a'],
            ['b'],
        ])
    })

    it('counts every row as dropped when the target lacks the table', async () => {
        const source = open()
        await source.run(sql`CREATE TABLE t (id TEXT)`)
        await source.run(sql`INSERT INTO t (id) VALUES ('a')`)
        const target = open()

        const counts = await restoreSalvage(
            target,
            await readSalvage(source, ['t']),
        )

        expect(counts).toEqual({ read: 1, restored: 0, dropped: 1 })
    })

    it('returns nothing, without throwing, for an unreadable source', async () => {
        const source = open({
            beforeExec: () => {
                throw new Error('database disk image is malformed')
            },
        })

        await expect(readSalvage(source, ['t'])).resolves.toEqual([])
    })

    it('throws a transient read error instead of leaving the table out', async () => {
        const source = open({
            beforeExec: () => {
                throw new Error('database is locked')
            },
        })

        const failure = await readSalvage(source, ['t']).catch(
            (error: unknown) => error,
        )

        expect(classifyDatabaseError(failure)).toBe('transient')
    })

    it('throws a transient write error instead of counting the rows dropped', async () => {
        const source = open()
        await source.run(sql`CREATE TABLE t (id TEXT)`)
        await source.run(sql`INSERT INTO t (id) VALUES ('a')`)
        const target = open({
            beforeExec: statement => {
                if (statement.startsWith('INSERT')) {
                    throw new Error('database or disk is full')
                }
            },
        })
        await target.run(sql`CREATE TABLE t (id TEXT)`)

        const failure = await restoreSalvage(
            target,
            await readSalvage(source, ['t']),
        ).catch((error: unknown) => error)

        expect(classifyDatabaseError(failure)).toBe('transient')
    })
})
