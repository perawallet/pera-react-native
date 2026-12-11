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

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dumpSqlite, restoreSqlite } from '../sqlDump'

describe('sqlDump', () => {
    let dir: string
    let dbPath: string

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'sql-dump-'))
        dbPath = join(dir, 'fixture.db')
        const db = new DatabaseSync(dbPath)
        db.exec(`
            CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, amount INTEGER, ratio REAL, payload BLOB);
            CREATE INDEX items_label ON items (label);
            CREATE TABLE pairs (b TEXT NOT NULL, a TEXT NOT NULL, PRIMARY KEY (a, b)) WITHOUT ROWID;
            INSERT INTO pairs VALUES ('x', 'b');
            INSERT INTO pairs VALUES ('y', 'a');
            INSERT INTO items (label, amount, ratio, payload) VALUES ('it''s' || char(10) || 'two lines', 9007199254740993, 2.0, X'00ff10');
            INSERT INTO items (label, amount, ratio, payload) VALUES (NULL, -5, 0.5, NULL);
            PRAGMA user_version = 3;
        `)
        db.close()
    })

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true })
    })

    it('writes the schema, then rows in rowid order, then the sequence and indexes', () => {
        const dump = dumpSqlite(dbPath)

        expect(
            dump.split('\n').filter(line => line.startsWith('INSERT')),
        ).toEqual(
            expect.arrayContaining([
                "INSERT INTO \"items\" VALUES(1,'it''s",
                'INSERT INTO "items" VALUES(2,NULL,-5,0.5,NULL);',
                "INSERT INTO sqlite_sequence VALUES('items',2);",
            ]),
        )
        expect(dump.indexOf('CREATE TABLE items')).toBeLessThan(
            dump.indexOf('CREATE INDEX items_label'),
        )
        expect(dump).toContain('PRAGMA user_version=3;')
        expect(dump.endsWith('COMMIT;\n')).toBe(true)
    })

    it('prints integers above 2^53, integral reals, newlines and blobs exactly', () => {
        const dump = dumpSqlite(dbPath)

        expect(dump).toContain(`,9007199254740993,2.0,X'00ff10');`)
        expect(dump).toContain("'it''s\ntwo lines'")
    })

    it('orders a WITHOUT ROWID table by its primary key', () => {
        const dump = dumpSqlite(dbPath)

        expect(dump.indexOf("VALUES('y','a')")).toBeLessThan(
            dump.indexOf("VALUES('x','b')"),
        )
    })

    it('dumps identically twice, and after a restore', () => {
        const first = dumpSqlite(dbPath)
        const second = dumpSqlite(dbPath)
        const restored = join(dir, 'restored.db')
        const copy = new DatabaseSync(restored)
        copy.exec(first)
        copy.close()

        expect(second).toBe(first)
        expect(dumpSqlite(restored)).toBe(first)
    })

    it('restores into memory with the same rows and sequence', () => {
        const db = restoreSqlite(dumpSqlite(dbPath))
        const stmt = db.prepare('SELECT amount FROM items WHERE id = 1')
        stmt.setReadBigInts(true)

        expect(stmt.get()).toEqual({ amount: 9007199254740993n })
        expect(
            db
                .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'items'")
                .get(),
        ).toEqual({ seq: 2 })
        db.close()
    })
})
