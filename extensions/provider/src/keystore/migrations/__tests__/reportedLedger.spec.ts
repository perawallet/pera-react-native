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

// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    MigrationFailedError,
    applyMigrations,
    keyValueLedger,
    memoryLedger,
    type MigrationLedger,
} from '@algorandfoundation/provider-migrations'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    deferRevisionToNextLaunch,
    resetDeferredRevisions,
    withDeferredRevisions,
} from '../deferredRevisions'
import { PREFLIGHT_MODULE_ID, REPAIRS_MODULE_ID } from '../moduleIds'
import { withReportedLedgerWrites } from '../reportedLedger'

const revision = (id: number) => ({
    id,
    name: `r${id}`,
    appliedAt: '2026-12-16T00:00:00.000Z',
})

const capture = (): MigrationOutcomeEvent[] => {
    const events: MigrationOutcomeEvent[] = []
    setMigrationOutcomeSink(event => events.push(event))
    return events
}

const throwingLedger = (error: Error, set = vi.fn()): MigrationLedger =>
    keyValueLedger({
        get: () => null,
        set: (...args) => {
            set(...args)
            throw error
        },
    })

afterEach(() => {
    setMigrationOutcomeSink(null)
    resetDeferredRevisions()
})

describe('withReportedLedgerWrites', () => {
    it('reports a rejected write as deferred and rethrows the same error', async () => {
        const events = capture()
        const error = new Error('MMKV write failed')
        const ledger = withReportedLedgerWrites(throwingLedger(error))

        await expect(
            ledger.write(PREFLIGHT_MODULE_ID, revision(2)),
        ).rejects.toBe(error)

        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-preflight/2',
                operation: 'run',
                outcome: 'deferred',
                reason: 'write-failed',
            },
        ])
    })

    it('reports nothing for a successful write and reads what was written', async () => {
        const events = capture()
        const ledger = withReportedLedgerWrites(memoryLedger())

        await ledger.write(PREFLIGHT_MODULE_ID, revision(2))

        expect(events).toEqual([])
        await expect(ledger.read()).resolves.toMatchObject({
            [PREFLIGHT_MODULE_ID]: { id: 2 },
        })
    })

    it('leaves the last event for the revision as deferred when the runner hits the failed write', async () => {
        const events = capture()
        const error = new Error('MMKV write failed')
        const ledger = withReportedLedgerWrites(
            withDeferredRevisions(throwingLedger(error)),
        )

        const run = applyMigrations({
            registry: [
                {
                    module: REPAIRS_MODULE_ID,
                    context: () => ({}),
                    migrations: [{ id: 1, name: 'r1', up: async () => {} }],
                },
            ],
            ledger,
        })

        await expect(run).rejects.toBeInstanceOf(MigrationFailedError)
        await run.catch((caught: MigrationFailedError) => {
            expect(caught.report.failed).toMatchObject([
                { module: REPAIRS_MODULE_ID, id: 1, error },
            ])
        })
        expect(events.at(-1)).toMatchObject({
            migrationId: 'keystore-repairs/1',
            operation: 'run',
            outcome: 'deferred',
            reason: 'write-failed',
        })
    })

    it('reports nothing when a deferral holds the write back', async () => {
        const events = capture()
        const set = vi.fn()
        const ledger = withReportedLedgerWrites(
            withDeferredRevisions(
                throwingLedger(new Error('MMKV write failed'), set),
            ),
        )

        deferRevisionToNextLaunch(PREFLIGHT_MODULE_ID, 2)
        await ledger.write(PREFLIGHT_MODULE_ID, revision(2))

        expect(set).not.toHaveBeenCalled()
        expect(events).toEqual([])
    })

    it('rethrows the ledger error when the module id is unknown', async () => {
        const events = capture()
        const error = new Error('MMKV write failed')
        const ledger = withReportedLedgerWrites(throwingLedger(error))

        await expect(
            ledger.write('not-a-keystore-module', revision(1)),
        ).rejects.toBe(error)

        expect(events).toEqual([])
    })
})
