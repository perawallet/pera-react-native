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

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readSnapshot } from '../../../../../../tools/release-fixtures/snapshot'
import { seedBoot } from './seedEnv'

const SEED_SQL = [
    'PRAGMA foreign_keys=OFF;',
    'BEGIN TRANSACTION;',
    'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT);',
    'INSERT INTO "t" VALUES(1,\'one\');',
    'COMMIT;',
    '',
].join('\n')

const load = async () => {
    const root = seedBoot({
        mmkv: { 'mmkv.default': {} },
        keychain: {},
        databaseSql: SEED_SQL,
    })
    const { standInHooks } = await import('../hooks')
    const sqlite = await import('../expoSqlite')
    const snapshot = await import('../snapshot')
    return { root, standInHooks, ...sqlite, ...snapshot }
}

describe('expo-sqlite stand-in', () => {
    it('dumps the seed when the database was never opened', async () => {
        const { dumpSnapshot } = await load()
        expect(dumpSnapshot().databaseSql).toBe(SEED_SQL)
    })

    it('materializes the seed and dumps it back equal', async () => {
        const { openDatabaseAsync, dumpSnapshot } = await load()
        const db = await openDatabaseAsync('pera.db')
        expect(await db.getAllAsync('SELECT name FROM t')).toEqual([
            { name: 'one' },
        ])
        expect(dumpSnapshot().databaseSql).toBe(SEED_SQL)
    })

    it('holds the serial inside a transaction and moves it at COMMIT', async () => {
        const { openDatabaseAsync, writeSerial } = await load()
        const db = await openDatabaseAsync('pera.db')
        const start = writeSerial()
        await db.execAsync('BEGIN')
        await db.runAsync('INSERT INTO t VALUES (2, ?)', ['two'])
        expect(writeSerial()).toBe(start)
        await db.execAsync('COMMIT')
        expect(writeSerial()).toBe(start + 1)
        await db.runAsync('INSERT INTO t VALUES (3, ?)', ['three'])
        expect(writeSerial()).toBe(start + 2)
    })

    it('reports write statements to the hook and skips reads and transaction control', async () => {
        const { openDatabaseAsync, standInHooks } = await load()
        const seen: unknown[] = []
        standInHooks.beforeWrite = location => seen.push(location)
        const db = await openDatabaseAsync('pera.db')
        await db.getAllAsync('SELECT * FROM t')
        await db.execAsync('BEGIN')
        await db.runAsync('INSERT INTO t VALUES (2, ?)', ['two'])
        await db.execAsync('COMMIT')
        expect(seen).toEqual([
            { store: 'sqlite', file: 'pera.db', statement: 'INSERT t' },
        ])
    })

    it('a stop sees committed rows only', async () => {
        const { root, openDatabaseAsync, captureStopState } = await load()
        const db = await openDatabaseAsync('pera.db')
        await db.execAsync('BEGIN')
        await db.runAsync('INSERT INTO t VALUES (2, ?)', ['uncommitted'])
        const dir = join(root, 'stop')
        captureStopState(dir)
        expect(readSnapshot(dir).databaseSql).not.toContain('uncommitted')
        expect(readFileSync(join(dir, 'database.sql'), 'utf8')).toContain(
            "'one'",
        )
    })
})
