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

import type { Nullable } from '@perawallet/wallet-core-shared'
import type { MigrationService } from '@perawallet/wallet-extension-platform'
import { runMigration, type MigrationRunResult } from './runMigration'
import type { MigrationRunOptions } from './types'

let inFlight: Nullable<Promise<MigrationRunResult>> = null

/**
 * A run that outlives a caller's deadline keeps going, so every later caller
 * (a splash retry, an import started from Settings) joins it instead of
 * running a second import over the same Pera 6 data. Joiners get the first
 * caller's options.
 */
export const runMigrationSingleFlight = (
    migration: MigrationService,
    options: MigrationRunOptions,
): Promise<MigrationRunResult> => {
    if (inFlight) return inFlight
    const run = runMigration(migration, options).finally(() => {
        if (inFlight === run) inFlight = null
    })
    inFlight = run
    return run
}
