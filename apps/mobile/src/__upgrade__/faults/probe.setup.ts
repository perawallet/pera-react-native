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

// Runs in the boot process only: it loads the stand-ins, which read the boot
// request when they are imported.

import { vi } from 'vitest'
import { writeSerial as keychainSerial } from '../standIns/keychain'
import { writeSerial as mmkvSerial } from '../standIns/mmkv'
import { writeSerial as sqliteSerial } from '../standIns/expoSqlite'
import { standInHooks } from '../standIns/hooks'
import { captureStopState } from '../standIns/snapshot'
import { AWAIT_PROBE_GLOBAL } from './awaitProbePlugin'
import type { RecordedMigrationEvent } from './contract'
import { bindStandIns, probe } from './probe'

// Mocked by file path, so every importer is hit, however it reaches the kit
// (the package index, a relative import, the kit's own snapshot module).
vi.mock(
    '../../../../../packages/shared/src/migration/read-result',
    async importOriginal => {
        const original =
            await importOriginal<
                typeof import('../../../../../packages/shared/src/migration/read-result')
            >()
        const { probe: live } = await import('./probe')
        return {
            ...original,
            readValue: <T>(value: T) => live.atRead(original.readValue(value)),
            readAbsent: () => live.atRead(original.readAbsent()),
            parseBridgedRead: <T>(
                raw: unknown,
                parseValue: (value: unknown) => T,
            ) => live.atRead(original.parseBridgedRead(raw, parseValue)),
        }
    },
)

// Recorded before the real reporter runs, so the pre-bind buffer cannot drop an event.
vi.mock(
    '../../../../../packages/shared/src/migration/outcome-reporter',
    async importOriginal => {
        const original =
            await importOriginal<
                typeof import('../../../../../packages/shared/src/migration/outcome-reporter')
            >()
        const { probe: live } = await import('./probe')
        return {
            ...original,
            reportMigrationOutcome: (
                event: Parameters<typeof original.reportMigrationOutcome>[0],
            ) => {
                // The same event type from the package's dist build.
                live.recordEvent(event as unknown as RecordedMigrationEvent)
                original.reportMigrationOutcome(event)
            },
        }
    },
)

bindStandIns({
    writeSerial: () => mmkvSerial() + keychainSerial() + sqliteSerial(),
    captureStopState,
})
standInHooks.beforeWrite = probe.beforeWrite
standInHooks.beforeKeychainRead = probe.beforeKeychainRead
;(globalThis as Record<string, unknown>)[AWAIT_PROBE_GLOBAL] = probe.atAwait
