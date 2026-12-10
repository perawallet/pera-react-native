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
     * Closes every connection to `name`, replaces any earlier kept copy and
     * renames the file with its `-wal` and `-shm` to the kept slot, so the next
     * `getDatabase(name)` starts empty. A host implements both aside methods
     * or neither.
     */
    moveAside?(name: string): Promise<void>
    /** Closes, deletes the live file trio and renames the kept copy back. */
    restoreAside?(name: string): Promise<void>
}
