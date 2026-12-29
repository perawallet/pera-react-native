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
import type {
    FaultReadReason,
    FaultSpec,
    InjectionKind,
    InjectionPoint,
    PointScope,
    StopState,
} from '../../../apps/mobile/src/__upgrade__/faults/contract.js'
import type { UpgradeFixtureSet } from '../sets.js'

export interface SetTrace {
    set: UpgradeFixtureSet
    /** The points the set's clean boot reached. */
    points: readonly InjectionPoint[]
}

export interface PlannedRun {
    kind: InjectionKind
    site: string
    scope: PointScope
    frame: string
    setId: string
    reason: Nullable<FaultReadReason>
    fault: Nullable<FaultSpec>
    stop: Nullable<StopState>
}

const compare = (a: string, b: string): number => {
    if (a < b) return -1
    return a > b ? 1 : 0
}

// A stepped set takes only the sites no other set reaches, so that adding one
// leaves the direct upgrades' runs as they were.
const byPreference = (a: UpgradeFixtureSet, b: UpgradeFixtureSet): number =>
    Number(a.from !== undefined) - Number(b.from !== undefined) ||
    b.kinds.length - a.kinds.length ||
    compare(a.id, b.id)

/**
 * One run per distinct kind and site (and read reason), in the set that
 * reached it with the most account kinds (ties: lowest id), a stepped set only
 * when no other reached it. Awaits that share
 * a stop state share one run, since a boot from the same bytes tells nothing
 * new; an await with no stop (nothing was written before it) has no state to
 * stop at and is not planned.
 */
export const planFaultRuns = (
    traces: readonly SetTrace[],
    options: {
        readReasons: readonly FaultReadReason[]
        pointFilter: Nullable<string>
    },
): PlannedRun[] => {
    const best = new Map<string, { trace: SetTrace; point: InjectionPoint }>()
    for (const trace of traces) {
        for (const point of trace.points) {
            if (
                options.pointFilter !== null &&
                !point.site.includes(options.pointFilter)
            ) {
                continue
            }
            const key = `${point.kind}\u0000${point.site}`
            const current = best.get(key)
            if (
                current === undefined ||
                byPreference(trace.set, current.trace.set) < 0
            ) {
                best.set(key, { trace, point })
            }
        }
    }

    const runs: PlannedRun[] = []
    const stopsTaken = new Set<string>()
    const ordered = [...best.values()].sort(
        (a, b) =>
            compare(a.point.kind, b.point.kind) ||
            compare(a.point.site, b.point.site),
    )
    for (const { trace, point } of ordered) {
        const base = {
            kind: point.kind,
            site: point.site,
            scope: point.scope,
            frame: point.frame,
            setId: trace.set.id,
        }
        if (point.kind === 'read' || point.kind === 'keychain-read') {
            for (const reason of options.readReasons) {
                runs.push({
                    ...base,
                    reason,
                    fault: { kind: point.kind, site: point.site, reason },
                    stop: null,
                })
            }
        } else if (point.kind === 'write') {
            runs.push({
                ...base,
                reason: null,
                fault: { kind: 'write', site: point.site },
                stop: null,
            })
        } else if (point.stop !== null) {
            const stopKey = `${trace.set.id}\u0000${point.stop.dir}`
            if (stopsTaken.has(stopKey)) continue
            stopsTaken.add(stopKey)
            runs.push({ ...base, reason: null, fault: null, stop: point.stop })
        }
    }
    return runs.sort(
        (a, b) =>
            compare(a.kind, b.kind) ||
            compare(a.site, b.site) ||
            compare(a.reason ?? '', b.reason ?? ''),
    )
}
