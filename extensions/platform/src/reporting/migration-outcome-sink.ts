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

import {
    AppError,
    ErrorCategory,
    MIGRATION_ACCOUNT_KINDS,
    MIGRATION_COUNT_KEYS,
    migrationGroupingKey,
    type MigrationOutcomeEvent,
    type MigrationOutcomeSink,
} from '@perawallet/wallet-core-shared'
import type { AnalyticsService } from '../analytics/models'
import type { CrashReportingService } from './models'

/** A crash report whose message is the grouping key and nothing else. */
export class MigrationOutcomeError extends AppError {
    constructor(event: MigrationOutcomeEvent) {
        super(migrationGroupingKey(event), { category: ErrorCategory.STORAGE })
        // Set explicitly so minification cannot rename the report's group.
        this.name = 'MigrationOutcomeError'
    }
}

const isLoudOutcome = (event: MigrationOutcomeEvent): boolean =>
    event.outcome === 'deferred' ||
    event.outcome === 'failed' ||
    event.outcome === 'refused' ||
    (event.counts?.downgraded ?? 0) > 0 ||
    (event.counts?.failed ?? 0) > 0 ||
    (event.counts?.recovered ?? 0) > 0

// The low end of a range: 0, 1, 2 for 2 to 4, 5 for 5 or more. Exact counts
// together can single out one wallet.
const coarse = (count: number): number => {
    if (count >= 5) return 5
    return Math.min(count, 2)
}

// Reads named fields only, so nothing the caller added can reach analytics.
const analyticsPayload = (
    event: MigrationOutcomeEvent,
): Record<string, string | number> => {
    const payload: Record<string, string | number> = {
        mechanism: event.mechanism,
        migration_id: event.migrationId,
        operation: event.operation,
        outcome: event.outcome,
        reason: event.outcome === 'applied' ? 'none' : event.reason,
    }
    for (const key of MIGRATION_COUNT_KEYS) {
        const count = event.counts?.[key]
        if (count !== undefined) payload[key] = coarse(count)
    }
    for (const kind of MIGRATION_ACCOUNT_KINDS) {
        const count = event.accounts?.[kind]
        if (count !== undefined) {
            payload[`accounts_${kind.replaceAll('-', '_')}`] = coarse(count)
        }
    }
    return payload
}

/**
 * Every event leaves a breadcrumb and an analytics event. The ones that
 * explain a lost wallet also become a non-fatal: crash reporting collects
 * whatever the analytics consent, which gates the rate-only events.
 */
export const createMigrationOutcomeSink =
    (
        crashReporting: CrashReportingService,
        analytics: AnalyticsService,
    ): MigrationOutcomeSink =>
    event => {
        let groupingKey: string
        try {
            groupingKey = migrationGroupingKey(event)
        } catch {
            return
        }
        // Separate tries: one failing service must not drop the others.
        try {
            crashReporting.logBreadcrumb(groupingKey)
        } catch {
            // Reporting never throws into a migration.
        }
        try {
            analytics.logEvent('migration_outcome', analyticsPayload(event))
        } catch {
            // Reporting never throws into a migration.
        }
        if (!isLoudOutcome(event)) return
        try {
            crashReporting.recordNonFatalError(
                new MigrationOutcomeError(event),
                groupingKey,
            )
        } catch {
            // Reporting never throws into a migration.
        }
    }
