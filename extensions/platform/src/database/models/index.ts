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

import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'

export type Database = SqliteRemoteDatabase

export interface DatabaseDriver {
    readonly driver: unknown
}

export interface DatabaseService {
    open(name: string): Promise<DatabaseDriver>
    getDatabase(name: string): Promise<Database>
    close(name: string): Promise<void>
    delete(name: string): Promise<void>
    /**
     * Closes every connection to `name` and renames the file with its `-wal`
     * and `-shm` to the kept slot, so the next `getDatabase(name)` starts
     * empty. The previous kept copy moves to an older slot and only the one
     * before it is deleted; a move that fails part-way puts every file back.
     * A host implements both aside methods or neither.
     */
    moveAside?(name: string): Promise<void>
    /**
     * Closes, deletes the live file trio and renames the newest kept copy
     * back. Rejects without touching the live files when there is none.
     */
    restoreAside?(name: string): Promise<void>
    /**
     * Deletes every kept copy of `name`. Leaves the live connection alone, so a
     * wipe can run it while other callers still hold the handle.
     */
    discardAside?(name: string): Promise<void>
}
