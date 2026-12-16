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

import type { DatabaseSync as DatabaseSyncInstance } from 'node:sqlite'

// Loaded at run time: on Node 22 vite's client environments can't resolve a static `node:sqlite` import.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

type Row = Record<string, unknown>

const quoteIdentifier = (name: string): string =>
    `"${name.replaceAll('"', '""')}"`

const formatReal = (value: number): string => {
    if (Number.isNaN(value)) return 'NULL'
    if (value === Infinity) return '9e999'
    if (value === -Infinity) return '-9e999'
    const text = String(value)
    // Exponent form already reads as a real; only a bare integer needs the `.0`.
    return /^-?\d+$/.test(text) ? `${text}.0` : text
}

const formatValue = (value: unknown): string => {
    if (value === null || value === undefined) return 'NULL'
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'number') return formatReal(value)
    if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`
    if (value instanceof Uint8Array) {
        return `X'${Buffer.from(value).toString('hex')}'`
    }
    throw new Error(`cannot dump a ${typeof value} value`)
}

const readRows = (
    db: DatabaseSyncInstance,
    sql: string,
    ...parameters: string[]
): Row[] => {
    const statement = db.prepare(sql)
    statement.setReadBigInts(true)
    return statement.all(...parameters) as Row[]
}

const text = (row: Row, column: string): string => String(row[column])

/**
 * The database as text in sqlite3 `.dump` order, so a diff of two captures
 * shows rows and nothing else. Tables come first in creation order, rows by
 * rowid (primary key for `WITHOUT ROWID`).
 */
export const dumpSqlite = (dbPath: string): string => {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
        const lines = ['PRAGMA foreign_keys=OFF;', 'BEGIN TRANSACTION;']
        const schema = readRows(
            db,
            "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL ORDER BY rowid",
        )
        const withoutRowid = new Set(
            readRows(db, 'PRAGMA table_list')
                .filter(row => Number(row.wr) === 1)
                .map(row => text(row, 'name')),
        )

        for (const entry of schema.filter(item => item.type === 'table')) {
            const name = text(entry, 'name')
            lines.push(`${text(entry, 'sql')};`)
            const columns = readRows(
                db,
                `PRAGMA table_info(${quoteIdentifier(name)})`,
            )
            const names = columns.map(column => text(column, 'name'))
            const order = withoutRowid.has(name)
                ? columns
                      .filter(column => Number(column.pk) > 0)
                      .sort((a, b) => Number(a.pk) - Number(b.pk))
                      .map(column => quoteIdentifier(text(column, 'name')))
                      .join(', ')
                : 'rowid'
            const rows = readRows(
                db,
                `SELECT * FROM ${quoteIdentifier(name)} ORDER BY ${order}`,
            )
            for (const row of rows) {
                const values = names.map(column => formatValue(row[column]))
                lines.push(
                    `INSERT INTO ${quoteIdentifier(name)} VALUES(${values.join(',')});`,
                )
            }
        }

        const hasSequence =
            readRows(
                db,
                "SELECT 1 AS found FROM sqlite_schema WHERE name = 'sqlite_sequence'",
            ).length > 0
        if (hasSequence) {
            lines.push('DELETE FROM sqlite_sequence;')
            for (const row of readRows(
                db,
                'SELECT name, seq FROM sqlite_sequence ORDER BY rowid',
            )) {
                lines.push(
                    `INSERT INTO sqlite_sequence VALUES(${formatValue(row.name)},${formatValue(row.seq)});`,
                )
            }
        }

        for (const type of ['index', 'trigger', 'view']) {
            for (const entry of schema.filter(item => item.type === type)) {
                lines.push(`${text(entry, 'sql')};`)
            }
        }

        const userVersion = Number(
            readRows(db, 'PRAGMA user_version')[0]?.user_version ?? 0,
        )
        if (userVersion !== 0) lines.push(`PRAGMA user_version=${userVersion};`)
        lines.push('COMMIT;')
        return `${lines.join('\n')}\n`
    } finally {
        db.close()
    }
}

/** Restores a dump into a fresh in-memory database. */
export const restoreSqlite = (sql: string): DatabaseSyncInstance => {
    const db = new DatabaseSync(':memory:')
    db.exec(sql)
    return db
}
