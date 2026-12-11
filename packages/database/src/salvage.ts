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

import { sql, type SQL } from 'drizzle-orm'
import type { Database } from '@perawallet/wallet-extension-platform'
import { DB_WRITE_CHUNK_SIZE, forEachWriteChunk } from './chunkedWrite'
import { classifyDatabaseError } from './errors'

export type SalvagedTable = {
    readonly table: string
    readonly columns: readonly string[]
    readonly rows: readonly (readonly unknown[])[]
}

export type SalvageCounts = { read: number; restored: number; dropped: number }

// Older SQLite builds cap a statement at 999 bound parameters.
const MAX_BOUND_PARAMETERS = 900

const COMMA = sql.raw(', ')

// A full disk or a locked file says nothing about the rows, so skipping or
// dropping them would publish a file missing user state; abort and let the
// next launch retry.
const rethrowIfTransient = (error: unknown): void => {
    if (classifyDatabaseError(error) === 'transient') throw error
}

const columnsOf = async (db: Database, table: string): Promise<string[]> => {
    const info = await db.values<[number, string]>(
        sql`PRAGMA table_info(${sql.identifier(table)})`,
    )
    return info.map(row => row[1])
}

/**
 * Reads the rows of the named tables from a database that failed to migrate.
 * A table that is missing or unreadable is left out; a transient error
 * (full disk, I/O, locked) is thrown.
 */
export const readSalvage = async (
    db: Database,
    tables: readonly string[],
): Promise<SalvagedTable[]> => {
    const salvaged: SalvagedTable[] = []
    for (const table of tables) {
        try {
            const columns = await columnsOf(db, table)
            if (columns.length === 0) continue
            const rows = await db.values<unknown[]>(
                sql`SELECT * FROM ${sql.identifier(table)}`,
            )
            salvaged.push({ table, columns, rows })
        } catch (error) {
            rethrowIfTransient(error)
            // The unreadable table stays in the kept file.
        }
    }
    return salvaged
}

const insertStatement = (
    table: string,
    columns: readonly string[],
    rows: readonly (readonly unknown[])[],
): SQL => {
    const names = sql.join(
        columns.map(column => sql.identifier(column)),
        COMMA,
    )
    const tuples = sql.join(
        rows.map(
            row =>
                sql`(${sql.join(
                    row.map(value => sql`${value}`),
                    COMMA,
                )})`,
        ),
        COMMA,
    )
    return sql`INSERT INTO ${sql.identifier(table)} (${names}) VALUES ${tuples}`
}

const restoreTable = async (
    db: Database,
    { table, columns, rows }: SalvagedTable,
): Promise<{ restored: number; dropped: number }> => {
    const targetColumns = new Set(await columnsOf(db, table))
    const sharedIndexes = columns.flatMap((column, index) =>
        targetColumns.has(column) ? [index] : [],
    )
    if (sharedIndexes.length === 0) return { restored: 0, dropped: rows.length }

    const sharedColumns = sharedIndexes.map(index => columns[index])
    const projected = rows.map(row => sharedIndexes.map(index => row[index]))
    const chunkSize = Math.max(
        1,
        Math.min(
            DB_WRITE_CHUNK_SIZE,
            Math.floor(MAX_BOUND_PARAMETERS / sharedColumns.length),
        ),
    )

    let restored = 0
    let dropped = 0
    await forEachWriteChunk(
        projected,
        async chunk => {
            try {
                await db.run(insertStatement(table, sharedColumns, chunk))
                restored += chunk.length
                return
            } catch (error) {
                rethrowIfTransient(error)
                // A conflicting row fails the whole statement; retry singly so
                // the others still land.
            }
            for (const row of chunk) {
                try {
                    await db.run(insertStatement(table, sharedColumns, [row]))
                    restored++
                } catch (error) {
                    rethrowIfTransient(error)
                    dropped++
                }
            }
        },
        chunkSize,
    )
    return { restored, dropped }
}

/**
 * Copies salvaged rows into the columns both schemas share. A plain `INSERT`,
 * so a conflict is counted as dropped rather than silently skipped; the row
 * stays in the kept file. A transient error (full disk, I/O, locked) is
 * thrown, since dropping the rows for it would lose them silently.
 */
export const restoreSalvage = async (
    db: Database,
    salvaged: readonly SalvagedTable[],
): Promise<SalvageCounts> => {
    const counts: SalvageCounts = { read: 0, restored: 0, dropped: 0 }
    for (const table of salvaged) {
        counts.read += table.rows.length
        try {
            const result = await restoreTable(db, table)
            counts.restored += result.restored
            counts.dropped += result.dropped
        } catch (error) {
            rethrowIfTransient(error)
            counts.dropped += table.rows.length
        }
    }
    return counts
}
