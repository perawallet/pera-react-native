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

import { describe, expect, it, vi } from 'vitest'
import {
    migrationGroupingKey,
    migrationId,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    MigrationOutcomeError,
    createMigrationOutcomeSink,
} from '../migration-outcome-sink'

const makeServices = () => ({
    crashReporting: {
        initializeCrashReporting: vi.fn(),
        recordNonFatalError: vi.fn(),
        logBreadcrumb: vi.fn(),
    },
    analytics: {
        initializeAnalytics: vi.fn(),
        logEvent: vi.fn(),
        setCollectionEnabled: vi.fn(),
    },
})

const wipeId = migrationId('legacy-wipe/store')

const applied: MigrationOutcomeEvent = {
    mechanism: 'legacy-wipe',
    migrationId: wipeId,
    operation: 'run',
    outcome: 'applied',
    counts: { seen: 2 },
}

describe('createMigrationOutcomeSink', () => {
    it('breadcrumbs and logs an applied event without a non-fatal', () => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(crashReporting, analytics)(applied)

        expect(crashReporting.logBreadcrumb).toHaveBeenCalledExactlyOnceWith(
            'migration:legacy-wipe:legacy-wipe/store:run:applied:none',
        )
        expect(analytics.logEvent).toHaveBeenCalledExactlyOnceWith(
            'migration_outcome',
            {
                mechanism: 'legacy-wipe',
                migration_id: 'legacy-wipe/store',
                operation: 'run',
                outcome: 'applied',
                reason: 'none',
                seen: 2,
            },
        )
        expect(crashReporting.recordNonFatalError).not.toHaveBeenCalled()
    })

    it.each([
        ['deferred', { outcome: 'deferred', reason: 'not-hydrated' }],
        ['failed', { outcome: 'failed', reason: 'threw' }],
        ['refused', { outcome: 'refused', reason: 'no-replacement' }],
    ] as const)('records a non-fatal for a %s outcome', (_label, result) => {
        const { crashReporting, analytics } = makeServices()
        const event: MigrationOutcomeEvent = { ...applied, ...result }

        createMigrationOutcomeSink(crashReporting, analytics)(event)

        const key = migrationGroupingKey(event)
        expect(crashReporting.recordNonFatalError).toHaveBeenCalledOnce()
        const [error, groupingKey] =
            crashReporting.recordNonFatalError.mock.calls[0] ?? []
        expect(error).toBeInstanceOf(MigrationOutcomeError)
        expect(error.name).toBe('MigrationOutcomeError')
        expect(error.message).toBe(key)
        expect(groupingKey).toBe(key)
    })

    it.each([
        [0, 0],
        [1, 1],
        [2, 2],
        [4, 2],
        [5, 5],
        [37, 5],
    ])('sends a count of %i as %i, never the exact number', (count, sent) => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )({ ...applied, counts: { seen: count }, accounts: { watch: count } })

        expect(analytics.logEvent).toHaveBeenCalledWith(
            'migration_outcome',
            expect.objectContaining({ seen: sent, accounts_watch: sent }),
        )
    })

    it('records a non-fatal for an applied event that downgraded accounts', () => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )({
            ...applied,
            mechanism: 'legacy-import',
            migrationId: migrationId('legacy-import/accounts/v2'),
            counts: { seen: 3, changed: 3, downgraded: 1, skipped: 2 },
            accounts: { 'post-quantum': 1, 'single-key': 1, watch: 1 },
        })

        expect(crashReporting.recordNonFatalError).toHaveBeenCalledOnce()
        expect(analytics.logEvent).toHaveBeenCalledWith('migration_outcome', {
            mechanism: 'legacy-import',
            migration_id: 'legacy-import/accounts/v2',
            operation: 'run',
            outcome: 'applied',
            reason: 'none',
            seen: 2,
            changed: 2,
            downgraded: 1,
            skipped: 2,
            accounts_single_key: 1,
            accounts_post_quantum: 1,
            accounts_watch: 1,
        })
    })

    it('records a non-fatal for an applied event that recovered a migration', () => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )({
            ...applied,
            mechanism: 'sqlite',
            migrationId: migrationId('0042_example'),
            counts: { changed: 1, recovered: 1 },
        })

        expect(crashReporting.recordNonFatalError).toHaveBeenCalledOnce()
        expect(analytics.logEvent).toHaveBeenCalledWith(
            'migration_outcome',
            expect.objectContaining({ changed: 1, recovered: 1 }),
        )
    })

    it('carries the deferred and declined counts in the payload', () => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )({
            ...applied,
            mechanism: 'keystore',
            migrationId: migrationId('keystore-repairs/9'),
            counts: { changed: 2, deferred: 1, declined: 3 },
        })

        expect(analytics.logEvent).toHaveBeenCalledWith(
            'migration_outcome',
            expect.objectContaining({ changed: 2, deferred: 1, declined: 2 }),
        )
    })

    it('records a non-fatal for an applied event that could not decode a record', () => {
        const { crashReporting, analytics } = makeServices()

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )({
            ...applied,
            mechanism: 'persisted-store',
            migrationId: migrationId('accounts-store/v7'),
            counts: { seen: 3, failed: 1 },
        })

        expect(crashReporting.recordNonFatalError).toHaveBeenCalledOnce()
        expect(analytics.logEvent).toHaveBeenCalledWith(
            'migration_outcome',
            expect.objectContaining({ seen: 2, failed: 1 }),
        )
    })

    it('sends only the named keys for an event cast with extras', () => {
        const { crashReporting, analytics } = makeServices()
        const smuggled = {
            ...applied,
            address: 'SECRETADDRESS',
            message: 'raw crypto error',
            counts: { seen: 1, extra: 9 },
        }

        createMigrationOutcomeSink(
            crashReporting,
            analytics,
        )(smuggled as MigrationOutcomeEvent)

        const payload = analytics.logEvent.mock.calls[0]?.[1] as object
        expect(Object.keys(payload).sort()).toEqual([
            'mechanism',
            'migration_id',
            'operation',
            'outcome',
            'reason',
            'seen',
        ])
    })

    it('still breadcrumbs and records the non-fatal when analytics throws, and does not throw', () => {
        const { crashReporting, analytics } = makeServices()
        analytics.logEvent.mockImplementation(() => {
            throw new Error('analytics off')
        })
        const sink = createMigrationOutcomeSink(crashReporting, analytics)

        expect(() =>
            sink({ ...applied, outcome: 'failed', reason: 'threw' }),
        ).not.toThrow()

        expect(crashReporting.logBreadcrumb).toHaveBeenCalledOnce()
        expect(crashReporting.recordNonFatalError).toHaveBeenCalledOnce()
    })

    it('still sends the analytics event when the breadcrumb throws', () => {
        const { crashReporting, analytics } = makeServices()
        crashReporting.logBreadcrumb.mockImplementation(() => {
            throw new Error('crashlytics off')
        })

        expect(() =>
            createMigrationOutcomeSink(crashReporting, analytics)(applied),
        ).not.toThrow()

        expect(analytics.logEvent).toHaveBeenCalledOnce()
    })

    it('does not throw when the event cannot be read', () => {
        const { crashReporting, analytics } = makeServices()
        const hostile = {
            ...applied,
            get mechanism(): never {
                throw new Error('hostile getter')
            },
        } as unknown as MigrationOutcomeEvent

        expect(() =>
            createMigrationOutcomeSink(crashReporting, analytics)(hostile),
        ).not.toThrow()

        expect(analytics.logEvent).not.toHaveBeenCalled()
    })
})
