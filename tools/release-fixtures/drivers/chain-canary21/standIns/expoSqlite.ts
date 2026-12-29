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
import { DatabaseSync } from 'node:sqlite'
import { RUN_DATABASE_FILE, readCaptureRequest } from '../../contract'
import { captureSeed } from './seed'

type BindValue = string | number | boolean | Uint8Array | null

const files = (): string => {
    const dir = join(readCaptureRequest().outDir, 'sqlite')
    mkdirSync(dir, { recursive: true })
    return dir
}

// Both connections the app opens for one name share a file, as WAL connections do.
const handles = new Map<string, DatabaseSync>()
let changes = 0

const handleFor = (name: string): DatabaseSync => {
    let handle = handles.get(name)
    if (handle === undefined) {
        const path = join(files(), name)
        const fresh = !existsSync(path)
        handle = new DatabaseSync(path)
        handles.set(name, handle)
        const databaseSql = captureSeed()?.databaseSql ?? ''
        if (fresh && name === RUN_DATABASE_FILE && databaseSql !== '') {
            handle.exec(databaseSql)
        }
    }
    return handle
}

const bind = (params: unknown): never[] => {
    const list = Array.isArray(params)
        ? params
        : params === undefined
          ? []
          : [params]
    return list.map(value =>
        typeof value === 'boolean' ? (value ? 1 : 0) : value,
    ) as never[]
}

class Connection {
    constructor(private readonly name: string) {}

    async execAsync(sql: string): Promise<void> {
        // WAL only matters to a device; the capture reads one rollback-journal file.
        handleFor(this.name).exec(
            sql.replace(/PRAGMA\s+journal_mode\s*=\s*WAL;?/gi, ''),
        )
        changes += 1
    }

    async runAsync(sql: string, params?: BindValue[]) {
        const result = handleFor(this.name)
            .prepare(sql)
            .run(...bind(params))
        changes += 1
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
    rmSync(join(files(), name), { force: true })
}

/** Closes every file so its last write is on disk before the run copies it. */
export const closeAllDatabases = (): void => {
    for (const handle of handles.values()) handle.close()
    handles.clear()
}

/** Grows with every statement that may have written, so a quiet period is observable. */
export const changeCount = (): number => changes
