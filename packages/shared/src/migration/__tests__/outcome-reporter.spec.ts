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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    MIGRATION_EVENT_BUFFER_LIMIT,
    migrationGroupingKey,
    migrationId,
    reportMigrationOutcome,
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '../outcome-reporter'

const appliedEvent = (id = 'legacy-wipe/store'): MigrationOutcomeEvent => ({
    mechanism: 'legacy-wipe',
    migrationId: migrationId(id),
    operation: 'run',
    outcome: 'applied',
})

const refusedEvent: MigrationOutcomeEvent = {
    mechanism: 'legacy-wipe',
    migrationId: migrationId('legacy-wipe/store'),
    operation: 'run',
    outcome: 'refused',
    reason: 'no-replacement',
    counts: { seen: 3, refused: 1 },
}

describe('outcome-reporter', () => {
    beforeEach(() => {
        // Drains whatever an earlier test left buffered, then unbinds.
        setMigrationOutcomeSink(vi.fn())
        setMigrationOutcomeSink(null)
    })

    describe('reportMigrationOutcome', () => {
        it('buffers events while no sink is bound and flushes them in order on bind', () => {
            const sink = vi.fn()
            reportMigrationOutcome(appliedEvent('a'))
            reportMigrationOutcome(refusedEvent)

            setMigrationOutcomeSink(sink)

            expect(sink.mock.calls.map(([event]) => event.migrationId)).toEqual(
                ['a', 'legacy-wipe/store'],
            )
        })

        it('empties the buffer once flushed, so a rebind does not replay it', () => {
            reportMigrationOutcome(appliedEvent())
            setMigrationOutcomeSink(vi.fn())
            const second = vi.fn()

            setMigrationOutcomeSink(second)

            expect(second).not.toHaveBeenCalled()
        })

        it('keeps only the first MIGRATION_EVENT_BUFFER_LIMIT events', () => {
            const sink = vi.fn()
            for (let i = 0; i < MIGRATION_EVENT_BUFFER_LIMIT + 1; i += 1) {
                reportMigrationOutcome(appliedEvent(`step-${i}`))
            }

            setMigrationOutcomeSink(sink)

            expect(sink).toHaveBeenCalledTimes(MIGRATION_EVENT_BUFFER_LIMIT)
            expect(sink.mock.calls.at(-1)?.[0].migrationId).toBe(
                `step-${MIGRATION_EVENT_BUFFER_LIMIT - 1}`,
            )
        })

        it('hands a bound sink the event directly', () => {
            const sink = vi.fn()
            setMigrationOutcomeSink(sink)

            reportMigrationOutcome(refusedEvent)

            expect(sink).toHaveBeenCalledExactlyOnceWith(refusedEvent)
        })

        it('buffers again after the sink is unbound', () => {
            setMigrationOutcomeSink(vi.fn())
            setMigrationOutcomeSink(null)
            reportMigrationOutcome(appliedEvent())
            const sink = vi.fn()

            setMigrationOutcomeSink(sink)

            expect(sink).toHaveBeenCalledOnce()
        })

        it('does not throw when the sink does, and the next event still arrives', () => {
            const sink = vi
                .fn()
                .mockImplementationOnce(() => {
                    throw new Error('sink failed')
                })
                .mockImplementation(() => {})
            setMigrationOutcomeSink(sink)

            expect(() =>
                reportMigrationOutcome(appliedEvent('a')),
            ).not.toThrow()
            reportMigrationOutcome(appliedEvent('b'))

            expect(sink).toHaveBeenCalledTimes(2)
            expect(sink.mock.calls[1]?.[0].migrationId).toBe('b')
        })

        it('does not throw on an event whose getter throws', () => {
            const hostile = {
                ...appliedEvent(),
                get mechanism(): never {
                    throw new Error('hostile')
                },
            }

            expect(() =>
                reportMigrationOutcome(hostile as MigrationOutcomeEvent),
            ).not.toThrow()
        })

        it('strips properties and non-numeric counts that a cast smuggled in', () => {
            const sink = vi.fn()
            setMigrationOutcomeSink(sink)
            const smuggled = {
                ...refusedEvent,
                address: 'SECRETADDRESS',
                message: 'raw crypto error',
                counts: {
                    seen: 3,
                    recovered: 1,
                    changed: '4',
                    refused: Number.NaN,
                    extra: 1,
                },
                accounts: { hd: 2, 'not-a-kind': 5 },
            }

            reportMigrationOutcome(smuggled as unknown as MigrationOutcomeEvent)

            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'legacy-wipe',
                migrationId: 'legacy-wipe/store',
                operation: 'run',
                outcome: 'refused',
                reason: 'no-replacement',
                counts: { seen: 3, recovered: 1 },
                accounts: { hd: 2 },
            })
        })
    })

    it('keeps the deferred and declined counts through the closed copy', () => {
        const sink = vi.fn()
        setMigrationOutcomeSink(sink)

        reportMigrationOutcome({
            ...refusedEvent,
            counts: { deferred: 2, declined: 1 },
        })

        expect(sink).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ counts: { deferred: 2, declined: 1 } }),
        )
    })

    describe('migrationGroupingKey', () => {
        it('joins the closed fields with the reason', () => {
            expect(migrationGroupingKey(refusedEvent)).toBe(
                'migration:legacy-wipe:legacy-wipe/store:run:refused:no-replacement',
            )
        })

        it('uses none when the outcome has no reason', () => {
            expect(migrationGroupingKey(appliedEvent())).toBe(
                'migration:legacy-wipe:legacy-wipe/store:run:applied:none',
            )
        })
    })

    describe('migrationId', () => {
        it.each([
            '0028_asset_prices_usd_change_24h',
            'legacy-wipe/store',
            'legacy-import/accounts/v2',
            'keystore-maintenance/quantum-repair',
        ])('accepts %s', value => {
            expect(migrationId(value)).toBe(value)
        })

        it.each([
            ['an empty string', ''],
            ['a value with a space', 'has space'],
            ['an 81-character value', 'a'.repeat(81)],
            ['a leading slash', '/leading'],
        ])('rejects %s without echoing the value', (_label, value) => {
            expect(() => migrationId(value)).toThrow('Invalid migration id')
            expect(() => migrationId(value)).not.toThrow(
                new RegExp(value.length > 0 ? value : 'unmatchable-value'),
            )
        })
    })
})
