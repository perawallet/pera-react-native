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

import type {
    InjectionKind,
    InjectionPoint,
} from '../../../apps/mobile/src/__upgrade__/faults/contract.js'
import type { FaultRunStatus, FaultViolation } from './faultInvariants.js'
import { FAULT_INVARIANT_TEXT } from './faultInvariants.js'
import type { PlannedRun } from './plan.js'
import { INVARIANT_TEXT } from '../invariants.js'

export interface FaultRunReport {
    run: PlannedRun
    status: FaultRunStatus
    violations: FaultViolation[]
    elapsedMs: number
}

export interface FaultReport {
    runs: FaultRunReport[]
    /** Distinct points each kind reached across all clean boots. */
    pointsByKind: Record<InjectionKind, number>
    boots: number
    elapsedMs: number
}

const textOf = (invariant: FaultViolation['invariant']): string =>
    invariant in FAULT_INVARIANT_TEXT
        ? FAULT_INVARIANT_TEXT[invariant as keyof typeof FAULT_INVARIANT_TEXT]
        : INVARIANT_TEXT[invariant as keyof typeof INVARIANT_TEXT]

const runLabel = (run: PlannedRun): string =>
    `${run.setId} ${run.kind} ${run.site}${run.reason === null ? '' : ` ${run.reason}`}`

export const formatFaultViolation = (
    run: PlannedRun,
    violation: FaultViolation,
): string =>
    `${runLabel(run)}: ${textOf(violation.invariant)}: ${violation.kind}: ${violation.detail}`

/** Counts distinct kind and site pairs, which is what the report calls a point. */
export const countPointsByKind = (
    points: readonly Pick<InjectionPoint, 'kind' | 'site'>[],
): Record<InjectionKind, number> => {
    const seen = new Set<string>()
    const counts: Record<InjectionKind, number> = {
        read: 0,
        'keychain-read': 0,
        write: 0,
        await: 0,
    }
    for (const point of points) {
        const key = `${point.kind}\u0000${point.site}`
        if (seen.has(key)) continue
        seen.add(key)
        counts[point.kind] += 1
    }
    return counts
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`

export const formatFaultReport = (report: FaultReport): string => {
    const lines: string[] = []
    for (const { run, status, violations, elapsedMs } of report.runs) {
        lines.push(
            `${status.padEnd(11)} ${run.kind} ${run.site}${run.reason === null ? '' : ` ${run.reason}`} ${run.setId} ${run.frame} (${seconds(elapsedMs)})`,
        )
        for (const violation of violations) {
            lines.push(`    ${formatFaultViolation(run, violation)}`)
        }
    }
    const statuses = new Map<FaultRunStatus, number>()
    for (const { status } of report.runs) {
        statuses.set(status, (statuses.get(status) ?? 0) + 1)
    }
    lines.push(
        '',
        `points: ${Object.entries(report.pointsByKind)
            .map(([kind, count]) => `${kind} ${count}`)
            .join(', ')}`,
        `runs: ${report.runs.length}${[...statuses].map(([status, count]) => `, ${status} ${count}`).join('')}`,
        `boots: ${report.boots}`,
        `elapsed: ${seconds(report.elapsedMs)}`,
    )
    return lines.join('\n')
}

export const faultReportJson = (report: FaultReport): string =>
    `${JSON.stringify(report, null, 2)}\n`
