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

import { existsSync, mkdirSync } from 'node:fs'
import {
    writeSnapshot,
    type CapturedSnapshot,
} from '../../../../../tools/release-fixtures/snapshot'
import { dumpSqlite } from '../../../../../tools/release-fixtures/sqlDump'
import { closeAllDatabases, databasePath } from './expoSqlite'
import { keychainState } from './keychain'
import { legacyState } from './legacyMigration'
import { seedSnapshot } from './seed'
import { mmkvState } from './mmkv'

// The seeded database is only written out when first opened; before that the disk still holds the seed.
const databaseSql = (): string =>
    existsSync(databasePath())
        ? dumpSqlite(databasePath())
        : seedSnapshot().databaseSql

/** The stored state now; closes the database first so its last write is on disk. */
export const dumpSnapshot = (): CapturedSnapshot => {
    closeAllDatabases()
    return {
        mmkv: mmkvState(),
        keychain: keychainState(),
        databaseSql: databaseSql(),
        legacy: legacyState(),
    }
}

/**
 * What a process killed right now leaves on disk: the stores as they stand, and
 * SQLite through a separate read-only connection, which sees committed rows only.
 */
export const captureStopState = (dir: string): void => {
    mkdirSync(dir, { recursive: true })
    writeSnapshot(dir, {
        mmkv: mmkvState(),
        keychain: keychainState(),
        databaseSql: databaseSql(),
        legacy: legacyState(),
    })
}
