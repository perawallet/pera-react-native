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
import type { RecordedMigrationEvent } from '../../../apps/mobile/src/__upgrade__/faults/contract.js'
import type { AccountKind } from '../../release-fixtures/drivers/contract.js'
import type { CapturedSnapshot } from '../../release-fixtures/snapshot.js'
import { ALL_INVARIANTS, checkBoot } from '../invariants.js'
import type { BootResult, UpgradeInvariant } from '../invariants.js'
import { advancedMarkers } from '../markers.js'
import type { AdvancedMarker } from '../markers.js'
import { diffSnapshots, isVolatile, removedSecretIds } from '../stateDiff.js'
import type { StateChange } from '../stateDiff.js'
import type { UpgradeSummary } from '../summary.js'
import { decisionRecordsOf } from './decisionRecords.js'
import type { PlannedRun } from './plan.js'

export type FaultInvariant =
    | 'no-secret-deleted'
    | 'no-permanent-decision'
    | 'converges'
    | 'fault-reported'

export const FAULT_INVARIANT_TEXT: Record<FaultInvariant, string> = {
    'no-secret-deleted': 'a failed step never deletes a secret',
    'no-permanent-decision':
        'a transient failure is retried, never recorded as a decision',
    converges:
        'the next clean launch ends where an undisturbed upgrade ends, with every key signing',
    'fault-reported': 'a failure that stopped a step is reported',
}

export interface FaultViolation {
    invariant: FaultInvariant | UpgradeInvariant
    kind: AccountKind | 'unattributed'
    detail: string
}

export type FaultRunStatus =
    | 'held'
    | 'absorbed'
    | 'violated'
    | 'not-reached'
    | 'boot-error'

export interface FaultedBoot {
    state: CapturedSnapshot
    events: readonly RecordedMigrationEvent[]
    /** Events reported before the fault fired; null when it never did. */
    firedAtEvent: Nullable<number>
}

/** Locations whose bytes differ between two clean boots of one seed: random draws, not behaviour. Added or removed locations are never listed. */
export const nondeterministicLocations = (
    first: CapturedSnapshot,
    twin: CapturedSnapshot,
): Set<string> =>
    new Set(
        diffSnapshots(first, twin)
            .filter(change => change.change === 'changed')
            .map(change => change.location),
    )

/** What differs between the clean boot and `other`, outside volatile state and the clean boots' own random draws. */
export const convergenceChanges = (
    clean: CapturedSnapshot,
    other: CapturedSnapshot,
    nondeterministic: ReadonlySet<string>,
): StateChange[] =>
    diffSnapshots(clean, other).filter(
        change =>
            !isVolatile(change.location) &&
            !(
                change.change === 'changed' &&
                nondeterministic.has(change.location)
            ),
    )

const TRANSIENT_OUTCOMES = new Set(['deferred', 'failed', 'refused'])

const provedBy = (events: readonly RecordedMigrationEvent[]): number =>
    events
        .filter(
            event =>
                event.operation === 'delete' && event.outcome === 'applied',
        )
        .reduce((sum, event) => sum + (event.proved ?? 0), 0)

const markerLabel = (marker: AdvancedMarker): string =>
    `${marker.mechanism} ${marker.migrationId ?? 'migration'}`

const lastRun = (
    events: readonly RecordedMigrationEvent[],
    marker: AdvancedMarker,
): RecordedMigrationEvent | undefined =>
    events
        .filter(
            event =>
                event.operation === 'run' &&
                event.mechanism === marker.mechanism &&
                event.migrationId === marker.migrationId,
        )
        .at(-1)

const violation = (
    invariant: FaultViolation['invariant'],
    detail: string,
): FaultViolation => ({ invariant, kind: 'unattributed', detail })

const noSecretDeleted = (
    seed: CapturedSnapshot,
    clean: BootResult,
    faulted: FaultedBoot,
    recovery: Nullable<BootResult>,
): FaultViolation[] => {
    const allowed = new Set(removedSecretIds(seed, clean.state))
    const found: FaultViolation[] = []
    const faultedRemoved = removedSecretIds(seed, faulted.state)
    for (const id of faultedRemoved.filter(removed => !allowed.has(removed))) {
        found.push(
            violation(
                'no-secret-deleted',
                `${id} was removed in the faulted boot, the clean boot keeps it`,
            ),
        )
    }
    const proved = provedBy(faulted.events)
    if (faultedRemoved.length > proved) {
        found.push(
            violation(
                'no-secret-deleted',
                `the faulted boot removed ${faultedRemoved.length} secrets and proved ${proved}`,
            ),
        )
    }
    if (recovery !== null) {
        for (const id of removedSecretIds(seed, recovery.state).filter(
            removed => !allowed.has(removed),
        )) {
            found.push(
                violation(
                    'no-secret-deleted',
                    `${id} was removed by the recovery boot, the clean boot keeps it`,
                ),
            )
        }
    }
    return found
}

const noPermanentDecision = (
    seed: CapturedSnapshot,
    clean: BootResult,
    faulted: FaultedBoot,
    recovery: Nullable<BootResult>,
): FaultViolation[] => {
    const found: FaultViolation[] = []

    const cleanDecisions = new Set(
        decisionRecordsOf(clean.state).map(
            record => `${record.register}\u0000${record.id}`,
        ),
    )
    const states: [string, CapturedSnapshot][] = [['faulted', faulted.state]]
    if (recovery !== null) states.push(['recovery', recovery.state])
    for (const [label, state] of states) {
        for (const record of decisionRecordsOf(state)) {
            if (!cleanDecisions.has(`${record.register}\u0000${record.id}`)) {
                found.push(
                    violation(
                        'no-permanent-decision',
                        `${record.register} holds ${record.id} after the ${label} boot, the clean boot does not`,
                    ),
                )
            }
        }
    }

    const cleanMarkers = advancedMarkers(seed, clean.state)
    const faultedMarkers = advancedMarkers(seed, faulted.state)
    for (const marker of faultedMarkers) {
        if (marker.migrationId === null) continue
        const event = lastRun(faulted.events, marker)
        if (event !== undefined && TRANSIENT_OUTCOMES.has(event.outcome)) {
            found.push(
                violation(
                    'no-permanent-decision',
                    `${markerLabel(marker)} advanced after a ${event.outcome} run`,
                ),
            )
            continue
        }
        const cleanEvent = lastRun(clean.output.events, marker)
        if (event?.outcome === 'skipped' && cleanEvent?.outcome === 'applied') {
            found.push(
                violation(
                    'no-permanent-decision',
                    `${markerLabel(marker)} advanced as skipped where the clean boot applied it`,
                ),
            )
            continue
        }
        if (
            !cleanMarkers.some(
                candidate =>
                    candidate.mechanism === marker.mechanism &&
                    candidate.migrationId === marker.migrationId,
            )
        ) {
            found.push(
                violation(
                    'no-permanent-decision',
                    `${markerLabel(marker)} advanced, the clean boot did not advance it`,
                ),
            )
        }
    }
    const sqliteRows = (markers: readonly AdvancedMarker[]): number =>
        markers.filter(marker => marker.migrationId === null).length
    if (sqliteRows(faultedMarkers) > sqliteRows(cleanMarkers)) {
        found.push(
            violation(
                'no-permanent-decision',
                'sqlite advanced more migrations than the clean boot did',
            ),
        )
    }
    return found
}

/**
 * Judges one fault run. `recovery` is null when the faulted state already
 * converged (absorbed); a stop run passes the stop state as `faulted` with no
 * `firedAtEvent`.
 */
export const checkFaultRun = (input: {
    run: PlannedRun
    seed: CapturedSnapshot
    before: UpgradeSummary
    clean: BootResult
    nondeterministic: ReadonlySet<string>
    faulted: FaultedBoot
    recovery: Nullable<BootResult>
}): { status: FaultRunStatus; violations: FaultViolation[] } => {
    const { run, seed, before, clean, nondeterministic, faulted, recovery } =
        input

    if (run.fault !== null && faulted.firedAtEvent === null) {
        return { status: 'not-reached', violations: [] }
    }

    const violations: FaultViolation[] = [
        ...noSecretDeleted(seed, clean, faulted, recovery),
        ...noPermanentDecision(seed, clean, faulted, recovery),
    ]

    if (recovery === null) {
        const changes = convergenceChanges(
            clean.state,
            faulted.state,
            nondeterministic,
        )
        for (const change of changes) {
            violations.push(
                violation(
                    'converges',
                    `no recovery boot ran and ${change.location} is ${change.change} against the clean boot`,
                ),
            )
        }
    } else {
        for (const change of convergenceChanges(
            clean.state,
            recovery.state,
            nondeterministic,
        )) {
            violations.push(
                violation(
                    'converges',
                    `${change.location} is ${change.change} against the clean boot`,
                ),
            )
        }
        violations.push(
            ...checkBoot({
                before,
                seed: faulted.state,
                boot: recovery,
                invariants: ALL_INVARIANTS,
            }),
        )

        const isReportable =
            run.fault !== null &&
            run.scope === 'migration' &&
            faulted.firedAtEvent !== null
        if (
            isReportable &&
            !faulted.events
                .slice(faulted.firedAtEvent ?? 0)
                .some(event => TRANSIENT_OUTCOMES.has(event.outcome))
        ) {
            violations.push(
                violation(
                    'fault-reported',
                    'no deferred, failed or refused event followed the fault',
                ),
            )
        }
    }

    if (violations.length > 0) return { status: 'violated', violations }
    return { status: recovery === null ? 'absorbed' : 'held', violations }
}
