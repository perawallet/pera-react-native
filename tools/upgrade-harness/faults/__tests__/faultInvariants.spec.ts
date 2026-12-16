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

import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
    BootOutput,
    SignCheck,
} from '../../../../apps/mobile/src/__upgrade__/bootContract'
import type { RecordedMigrationEvent } from '../../../../apps/mobile/src/__upgrade__/faults/contract'
import { readSnapshotRecords } from '../../../release-fixtures/keystoreRecords'
import { readSnapshot } from '../../../release-fixtures/snapshot'
import type { CapturedSnapshot } from '../../../release-fixtures/snapshot'
import type { BootResult } from '../../invariants'
import { summarizeSnapshot } from '../../summary'
import {
    checkFaultRun,
    convergenceChanges,
    nondeterministicLocations,
} from '../faultInvariants'
import type { FaultedBoot } from '../faultInvariants'
import type { PlannedRun } from '../plan'

const SET = resolve(
    import.meta.dirname,
    '../../../../release-fixtures/v8.0.0/ios/mix',
)
const LEDGER_KEY = '@algorandfoundation/provider-migrations'
const REPAIRS = 'com.perawallet.wallet/keystore-repairs'

const seed = readSnapshot(SET)
const before = summarizeSnapshot(seed)

const clone = (snapshot: CapturedSnapshot): CapturedSnapshot =>
    JSON.parse(JSON.stringify(snapshot)) as CapturedSnapshot

const withRepairsAt = (snapshot: CapturedSnapshot, id: number) => {
    const ledger = JSON.parse(
        snapshot.mmkv['pera-provider-migrations'][LEDGER_KEY] as string,
    )
    ledger[REPAIRS].id = id
    snapshot.mmkv['pera-provider-migrations'][LEDGER_KEY] =
        JSON.stringify(ledger)
}

const event = (
    migrationId: string,
    outcome: 'applied' | 'deferred' | 'skipped',
): RecordedMigrationEvent =>
    ({
        mechanism: 'keystore',
        migrationId,
        operation: 'run',
        outcome,
        ...(outcome === 'deferred' ? { reason: 'locked' } : {}),
        ...(outcome === 'skipped' ? { reason: 'nothing-to-do' } : {}),
    }) as RecordedMigrationEvent

const signed = (): SignCheck[] => [
    ...before.accounts
        .filter(account => account.canSign)
        .map(account => ({
            target: {
                subject: 'account' as const,
                address: account.address,
                kind: account.kind,
            },
            outcome: 'confirmed' as const,
            reason: null,
        })),
    ...before.passkeyIds.map(credentialId => ({
        target: { subject: 'passkey' as const, credentialId },
        outcome: 'confirmed' as const,
        reason: null,
    })),
]

const bootOf = (
    state: CapturedSnapshot,
    events: RecordedMigrationEvent[] = [],
): BootResult => ({
    request: {} as BootResult['request'],
    state,
    output: {
        initError: null,
        events,
        signed: signed(),
        probe: { points: [], firedAtEvent: null, events },
    } satisfies BootOutput,
})

const faultedOf = (
    state: CapturedSnapshot,
    events: RecordedMigrationEvent[] = [],
    firedAtEvent: number | null = 0,
): FaultedBoot => ({ state, events, firedAtEvent })

const writeRun = (scope: 'migration' | 'boot' = 'migration'): PlannedRun => ({
    kind: 'write',
    site: 'mmkv/keystore/m/<id>:set',
    scope,
    frame: 'a.ts:1 (f)',
    setId: 'v8.0.0/ios/mix',
    reason: null,
    fault: { kind: 'write', site: 'mmkv/keystore/m/<id>:set' },
    stop: null,
})

const NOTE = 'com.perawallet.wallet/declined-records/'
const DEFERRED = [event('keystore-repairs/9', 'deferred')]

const judge = (input: {
    run?: PlannedRun
    clean?: BootResult
    faulted?: FaultedBoot
    recovery?: BootResult | null
    nondeterministic?: ReadonlySet<string>
}) =>
    checkFaultRun({
        run: input.run ?? writeRun(),
        seed,
        before,
        clean: input.clean ?? bootOf(clone(seed)),
        nondeterministic: input.nondeterministic ?? new Set(),
        faulted: input.faulted ?? faultedOf(clone(seed), DEFERRED),
        recovery:
            input.recovery === undefined ? bootOf(clone(seed)) : input.recovery,
    })

describe('checkFaultRun', () => {
    it('holds when the fault is reported and the recovery converges', () => {
        expect(judge({})).toEqual({ status: 'held', violations: [] })
    })

    it('is absorbed when the faulted state already converges and no recovery ran', () => {
        expect(
            judge({ faulted: faultedOf(clone(seed)), recovery: null }),
        ).toEqual({
            status: 'absorbed',
            violations: [],
        })
    })

    it('is not reached when the fault never fired', () => {
        expect(
            judge({ faulted: faultedOf(clone(seed), [], null) }).status,
        ).toBe('not-reached')
    })

    it('flags a declined id the clean boot lacks', () => {
        const state = clone(seed)
        state.mmkv['pera-provider-migrations'][`${NOTE}mod`] = JSON.stringify([
            'k1',
        ])

        const result = judge({ faulted: faultedOf(state, DEFERRED) })

        expect(result.status).toBe('violated')
        expect(result.violations).toContainEqual(
            expect.objectContaining({
                invariant: 'no-permanent-decision',
                detail: expect.stringContaining('declined/mod holds k1'),
            }),
        )
    })

    it('flags a revision ledgered with a deferred event', () => {
        const state = clone(seed)
        withRepairsAt(state, 6)
        const clean = clone(seed)
        withRepairsAt(clean, 6)

        const result = judge({
            clean: bootOf(clean, [event('keystore-repairs/6', 'applied')]),
            faulted: faultedOf(state, [
                event('keystore-repairs/6', 'deferred'),
            ]),
        })

        expect(result.violations).toContainEqual(
            expect.objectContaining({
                invariant: 'no-permanent-decision',
                detail: expect.stringContaining('after a deferred run'),
            }),
        )
    })

    it('flags a step skipped where the clean boot applied it', () => {
        const state = clone(seed)
        withRepairsAt(state, 6)
        const clean = clone(seed)
        withRepairsAt(clean, 6)

        const result = judge({
            clean: bootOf(clean, [event('keystore-repairs/6', 'applied')]),
            faulted: faultedOf(state, [
                event('keystore-repairs/9', 'deferred'),
                event('keystore-repairs/6', 'skipped'),
            ]),
            recovery: bootOf(clone(clean), []),
        })

        expect(result.violations).toContainEqual(
            expect.objectContaining({
                invariant: 'no-permanent-decision',
                detail: expect.stringContaining(
                    'skipped where the clean boot applied',
                ),
            }),
        )
    })

    it('flags a marker the clean boot did not advance', () => {
        const state = clone(seed)
        withRepairsAt(state, 6)

        const result = judge({
            faulted: faultedOf(state, [
                event('keystore-repairs/9', 'deferred'),
                event('keystore-repairs/6', 'applied'),
            ]),
        })

        expect(result.violations).toContainEqual(
            expect.objectContaining({
                invariant: 'no-permanent-decision',
                detail: expect.stringContaining(
                    'the clean boot did not advance',
                ),
            }),
        )
    })

    it('flags a secret the faulted boot removed and the clean boot keeps', () => {
        const record = readSnapshotRecords(seed).find(
            candidate =>
                candidate.layout === 'split' && candidate.secret !== undefined,
        )!
        const state = clone(seed)
        delete state.mmkv.keystore[`m/${record.id}`]

        const result = judge({ faulted: faultedOf(state, DEFERRED) })

        expect(result.violations).toContainEqual(
            expect.objectContaining({
                invariant: 'no-secret-deleted',
                detail: expect.stringContaining(record.id),
            }),
        )
    })

    it('flags a recovery that differs outside volatile state and the twin locations', () => {
        const recovery = clone(seed)
        recovery.mmkv['mmkv.default']['extra'] = 'x'
        recovery.mmkv['mmkv.default']['note::launches'] = '9'

        const result = judge({ recovery: bootOf(recovery) })

        expect(result.violations).toEqual([
            expect.objectContaining({
                invariant: 'converges',
                detail: expect.stringContaining(
                    'mmkv/mmkv.default/extra is added',
                ),
            }),
        ])
    })

    it('ignores a change where the twin differs, but never a removed location', () => {
        const clean = clone(seed)
        clean.mmkv['mmkv.default']['rand'] = 'a'
        const changed = clone(clean)
        changed.mmkv['mmkv.default']['rand'] = 'b'
        const location = 'mmkv/mmkv.default/rand'

        expect(
            judge({
                clean: bootOf(clean),
                recovery: bootOf(changed),
                nondeterministic: new Set([location]),
            }).violations,
        ).toEqual([])

        const removed = clone(clean)
        delete removed.mmkv['mmkv.default']['rand']
        expect(
            judge({
                clean: bootOf(clean),
                recovery: bootOf(removed),
                nondeterministic: new Set([location]),
            }).violations,
        ).toEqual([
            expect.objectContaining({
                invariant: 'converges',
                detail: expect.stringContaining('removed'),
            }),
        ])
    })

    it('flags a recovery boot that fails the boot invariants', () => {
        const recovery = bootOf(clone(seed))
        recovery.output.signed = []

        expect(
            judge({ recovery }).violations.some(
                violation => violation.invariant === 'still-signs',
            ),
        ).toBe(true)
    })

    it('flags a migration-scope fault with no deferred, failed or refused event after it', () => {
        const result = judge({ faulted: faultedOf(clone(seed), []) })

        expect(result.violations).toEqual([
            expect.objectContaining({ invariant: 'fault-reported' }),
        ])
    })

    it('does not look for an event after a boot-scope fault or a stop', () => {
        expect(
            judge({
                run: writeRun('boot'),
                faulted: faultedOf(clone(seed), []),
            }).violations,
        ).toEqual([])
        const stop: PlannedRun = {
            ...writeRun(),
            kind: 'await',
            fault: null,
            stop: { dir: '/stops/1' },
        }
        expect(
            judge({
                run: stop,
                faulted: faultedOf(clone(seed), [], null),
            }),
        ).toEqual({ status: 'held', violations: [] })
    })
})

describe('nondeterministicLocations', () => {
    it('lists changed locations only', () => {
        const first = clone(seed)
        const twin = clone(seed)
        first.mmkv['mmkv.default']['rand'] = 'a'
        twin.mmkv['mmkv.default']['rand'] = 'b'
        twin.mmkv['mmkv.default']['only-twin'] = 'c'

        expect([...nondeterministicLocations(first, twin)]).toEqual([
            'mmkv/mmkv.default/rand',
        ])
    })
})

describe('convergenceChanges', () => {
    it('is empty for equal snapshots', () => {
        expect(convergenceChanges(seed, clone(seed), new Set())).toEqual([])
    })
})
