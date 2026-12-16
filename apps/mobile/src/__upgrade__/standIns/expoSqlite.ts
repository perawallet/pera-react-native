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

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync as DatabaseSyncInstance } from 'node:sqlite'
import { standInHooks } from './hooks'
import { seedSnapshot, sqliteDir } from './seed'
import { sqlStatementShape } from '../faults/sites'

// Loaded at run time: on Node 22 vite's client environments can't resolve a static `node:sqlite` import.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

type BindValue = string | number | boolean | Uint8Array | null

const DATABASE_FILE = 'pera.db'

const files = (): string => {
    mkdirSync(sqliteDir(), { recursive: true })
    return sqliteDir()
}

// Both connections the app opens for one name share a file, as WAL connections do.
const handles = new Map<string, DatabaseSyncInstance>()
let statements = 0
let serial = 0
const pending = new Set<string>()

export const databasePath = (name: string = DATABASE_FILE): string =>
    join(files(), name)

const handleFor = (name: string): DatabaseSyncInstance => {
    let handle = handles.get(name)
    if (handle === undefined) {
        const fresh = !existsSync(databasePath(name))
        handle = new DatabaseSync(databasePath(name))
        handles.set(name, handle)
        const { databaseSql } = seedSnapshot()
        if (fresh && name === DATABASE_FILE && databaseSql !== '') {
            handle.exec(databaseSql)
        }
    }
    return handle
}

const bind = (params: unknown): never[] => {
    let list: unknown[] = []
    if (Array.isArray(params)) list = params
    else if (params !== undefined) list = [params]
    return list.map(value => {
        if (typeof value !== 'boolean') return value
        return value ? 1 : 0
    }) as never[]
}

// A write counts once it is committed: inside a transaction nothing is on disk yet.
const afterStatement = (name: string, wrote: boolean): void => {
    statements += 1
    if (wrote) pending.add(name)
    if (pending.has(name) && !handleFor(name).isTransaction) {
        pending.delete(name)
        serial += 1
    }
}

const beforeStatement = (name: string, sql: string): boolean => {
    const statement = sqlStatementShape(sql)
    if (statement === null) return false
    standInHooks.beforeWrite({ store: 'sqlite', file: name, statement })
    return true
}

class Connection {
    constructor(private readonly name: string) {}

    async execAsync(sql: string): Promise<void> {
        // WAL only matters to a device; the replay reads one rollback-journal file.
        const text = sql.replace(/PRAGMA\s+journal_mode\s*=\s*WAL;?/gi, '')
        const wrote = beforeStatement(this.name, text)
        handleFor(this.name).exec(text)
        afterStatement(this.name, wrote || /COMMIT|END/i.test(text))
    }

    async runAsync(sql: string, params?: BindValue[]) {
        const wrote = beforeStatement(this.name, sql)
        const result = handleFor(this.name)
            .prepare(sql)
            .run(...bind(params))
        afterStatement(this.name, wrote || /^\s*(COMMIT|END)/i.test(sql))
        return {
            changes: Number(result.changes),
            lastInsertRowId: Number(result.lastInsertRowid),
        }
    }

    async getAllAsync(sql: string, params?: BindValue[]) {
        return handleFor(this.name)
            .prepare(sql)
            .all(...bind(params))
    }

    async closeAsync(): Promise<void> {}
}

export const openDatabaseAsync = async (
    name: string,
    _options?: { useNewConnection?: boolean },
): Promise<Connection> => new Connection(name)

export const deleteDatabaseAsync = async (name: string): Promise<void> => {
    handles.get(name)?.close()
    handles.delete(name)
    rmSync(databasePath(name), { force: true })
}

/** Closes every file so its last write is on disk before it is read. */
export const closeAllDatabases = (): void => {
    for (const handle of handles.values()) handle.close()
    handles.clear()
}

/** Grows with every committed write. */
export const writeSerial = (): number => serial

/** Grows with every statement, so a quiet period is observable. */
export const statementCount = (): number => statements
