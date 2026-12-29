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

export {
    initializeDatabase,
    getDatabase,
    resetDatabase,
    deleteDatabase,
    clearDatabase,
    discardKeptDatabase,
    PHISHING_LIST_TABLES,
    type Database,
    type InitializeDatabaseOptions,
} from './database'
export {
    runMigrations,
    type MigrationConfig,
    type MigrationRecovery,
    type MigrationRunResult,
    type RunMigrationsOptions,
} from './migrator'
export {
    classifyDatabaseError,
    DatabaseSchemaMismatchError,
    type DatabaseErrorKind,
    type DatabaseSchemaMismatch,
} from './errors'
export {
    openDatabaseSession,
    DatabaseClearedError,
    endDatabaseSessions,
    resumeDatabaseSessions,
    suspendDatabaseSessions,
    type DatabaseSession,
} from './session'
export { migrations } from './migrations'
export {
    decimalColumn,
    decimalJsonColumn,
    parseDecimalJson,
    stringifyDecimalJson,
} from './columns'
export { DB_WRITE_CHUNK_SIZE, forEachWriteChunk } from './chunkedWrite'
