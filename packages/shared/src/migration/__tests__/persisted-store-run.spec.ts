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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { setMigrationOutcomeSink } from '../outcome-reporter'
import { reportPersistedStoreRun } from '../persisted-store-run'

vi.mock('../../utils/logging', () => ({
    logger: { critical: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

describe('reportPersistedStoreRun', () => {
    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    it('reports a run event for the store at its code version, with counts', () => {
        const sink = vi.fn()
        setMigrationOutcomeSink(sink)

        reportPersistedStoreRun(
            'accounts-store',
            7,
            { outcome: 'applied' },
            { seen: 3, failed: 1 },
        )

        expect(sink).toHaveBeenCalledExactlyOnceWith({
            mechanism: 'persisted-store',
            migrationId: 'accounts-store/v7',
            operation: 'run',
            outcome: 'applied',
            counts: { seen: 3, failed: 1 },
        })
    })

    it('carries a reason and no counts when the run did not apply', () => {
        const sink = vi.fn()
        setMigrationOutcomeSink(sink)

        reportPersistedStoreRun('accounts-store', 7, {
            outcome: 'failed',
            reason: 'threw',
        })

        expect(sink).toHaveBeenCalledExactlyOnceWith({
            mechanism: 'persisted-store',
            migrationId: 'accounts-store/v7',
            operation: 'run',
            outcome: 'failed',
            reason: 'threw',
        })
    })
})
