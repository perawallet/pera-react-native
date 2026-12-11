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

import { describe, expectTypeOf, it } from 'vitest'
import {
    MIGRATION_ACCOUNT_KINDS,
    MIGRATION_COUNT_KEYS,
    MIGRATION_EVENT_BUFFER_LIMIT,
    migrationGroupingKey,
    migrationId,
    reportMigrationOutcome,
    setMigrationOutcomeSink,
    type MigrationAccountCounts,
    type MigrationAccountKind,
    type MigrationCounts,
    type MigrationDeferReason,
    type MigrationFailReason,
    type MigrationId,
    type MigrationMechanism,
    type MigrationOperation,
    type MigrationOutcome,
    type MigrationOutcomeEvent,
    type MigrationOutcomeResult,
    type MigrationOutcomeSink,
    type MigrationReason,
    type MigrationRefuseReason,
    type MigrationSkipReason,
} from '../../index'

const id = migrationId('legacy-wipe/store')

const applied = {
    mechanism: 'legacy-import',
    migrationId: id,
    operation: 'run',
    outcome: 'applied',
} as const

describe('MigrationOutcomeEvent types', () => {
    it('does not accept a plain string as a migration id', () => {
        expectTypeOf<string>().not.toExtend<MigrationId>()

        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            // @ts-expect-error a string that was not minted by migrationId()
            migrationId: 'legacy-wipe/store',
            operation: 'run',
            outcome: 'applied',
        })
    })

    it('does not accept free text as a reason', () => {
        expectTypeOf(reportMigrationOutcome).toBeCallableWith({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'failed',
            reason: 'threw',
        })

        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'failed',
            // @ts-expect-error a message, not a reason code
            reason: 'decrypt failed for SECRETADDRESS',
        })
    })

    it('does not accept a message, error or address property', () => {
        expectTypeOf(reportMigrationOutcome).toBeCallableWith(applied)

        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error free-form properties cannot ride on an event
            message: 'anything',
        })
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error free-form properties cannot ride on an event
            error: new Error('raw crypto error'),
        })
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error free-form properties cannot ride on an event
            address: 'SECRETADDRESS',
        })
    })

    it('only takes numbers in counts and known kinds in accounts', () => {
        expectTypeOf(reportMigrationOutcome).toBeCallableWith({
            ...applied,
            counts: { seen: 3 },
            accounts: { watch: 1 },
        })

        reportMigrationOutcome({
            mechanism: 'legacy-import',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error a count is a number
            counts: { seen: '3' },
        })
        reportMigrationOutcome({
            mechanism: 'legacy-import',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error an unknown key could be an address
            accounts: { SECRETADDRESS: 1 },
        })
    })

    it('pairs each outcome with its own reasons', () => {
        expectTypeOf(reportMigrationOutcome).toBeCallableWith({
            ...applied,
            outcome: 'skipped',
            reason: 'nothing-to-do',
        })
        expectTypeOf(reportMigrationOutcome).toBeCallableWith({
            mechanism: 'sqlite',
            migrationId: id,
            operation: 'run',
            outcome: 'refused',
            reason: 'schema-newer',
        })

        // @ts-expect-error failed needs a reason
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'failed',
        })
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'skipped',
            // @ts-expect-error threw is a failure reason, not a skip reason
            reason: 'threw',
        })
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: id,
            operation: 'run',
            outcome: 'applied',
            // @ts-expect-error an applied outcome has no reason
            reason: 'nothing-to-do',
        })
    })

    it('exposes the closed unions and keys', () => {
        expectTypeOf<MigrationMechanism>().toEqualTypeOf<
            | 'sqlite'
            | 'persisted-store'
            | 'keystore'
            | 'legacy-import'
            | 'legacy-wipe'
        >()
        expectTypeOf<MigrationOperation>().toEqualTypeOf<
            'run' | 'delete' | 'snapshot' | 'restore' | 'release' | 'rebuild'
        >()
        expectTypeOf<MigrationOutcome>().toEqualTypeOf<
            'applied' | 'skipped' | 'deferred' | 'failed' | 'refused'
        >()
        expectTypeOf<
            MigrationOutcomeEvent['outcome']
        >().toEqualTypeOf<MigrationOutcome>()
        expectTypeOf<MigrationReason>().toEqualTypeOf<
            | MigrationSkipReason
            | MigrationDeferReason
            | MigrationFailReason
            | MigrationRefuseReason
        >()
        expectTypeOf<MigrationOutcomeResult>().toExtend<{
            readonly outcome: MigrationOutcome
        }>()
        expectTypeOf(MIGRATION_ACCOUNT_KINDS).toEqualTypeOf<
            readonly [
                'hd',
                'single-key',
                'post-quantum',
                'hardware',
                'multisig',
                'watch',
            ]
        >()
        expectTypeOf(MIGRATION_COUNT_KEYS).toEqualTypeOf<
            readonly [
                'seen',
                'changed',
                'downgraded',
                'failed',
                'refused',
                'recovered',
                'skipped',
                'deferred',
                'declined',
            ]
        >()
        expectTypeOf<MigrationCounts>().toEqualTypeOf<
            Record<
                | 'seen'
                | 'changed'
                | 'downgraded'
                | 'failed'
                | 'refused'
                | 'recovered'
                | 'skipped'
                | 'deferred'
                | 'declined',
                number
            >
        >()
        expectTypeOf<MigrationAccountCounts>().toEqualTypeOf<
            Partial<Record<MigrationAccountKind, number>>
        >()
    })

    it('reaches the package index', () => {
        expectTypeOf(MIGRATION_EVENT_BUFFER_LIMIT).toBeNumber()
        expectTypeOf(migrationGroupingKey).returns.toBeString()
        expectTypeOf(migrationId).returns.toEqualTypeOf<MigrationId>()
        expectTypeOf(setMigrationOutcomeSink)
            .parameter(0)
            .toEqualTypeOf<MigrationOutcomeSink | null>()
    })
})
