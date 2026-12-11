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

import { afterEach, describe, it, expect, vi } from 'vitest'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    reportLegacyImportGateDecision,
    type LegacyImportGateDecision,
} from '../reportLegacyImportGateDecision'

describe('reportLegacyImportGateDecision', () => {
    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    it.each([
        ['shown', { outcome: 'applied' }],
        ['skipped', { outcome: 'skipped', reason: 'opted-out' }],
        ['flag-off', { outcome: 'skipped', reason: 'flag-off' }],
        ['check-failed', { outcome: 'failed', reason: 'threw' }],
        ['timed-out', { outcome: 'failed', reason: 'timed-out' }],
    ] as [LegacyImportGateDecision, Partial<MigrationOutcomeEvent>][])(
        'maps %s to its outcome',
        (decision, expected) => {
            const sink = vi.fn<(event: MigrationOutcomeEvent) => void>()
            setMigrationOutcomeSink(sink)

            reportLegacyImportGateDecision(decision)

            expect(sink).toHaveBeenCalledTimes(1)
            expect(sink).toHaveBeenCalledWith({
                mechanism: 'legacy-import',
                migrationId: 'legacy-import/gate',
                operation: 'run',
                ...expected,
            })
        },
    )
})
