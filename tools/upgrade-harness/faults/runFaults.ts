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

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
    BOOT_OUTPUT_FILE,
    BOOT_STATE_DIR,
} from '../../../apps/mobile/src/__upgrade__/bootContract.js'
import { readSnapshot } from '../../release-fixtures/snapshot.js'
import {
    bootRequestFor,
    mapWithConcurrency,
    runBoot,
    signersOf,
} from '../replay.js'
import type { ReplayOptions, RunContext } from '../replay.js'
import type { BootResult } from '../invariants.js'
import { summarizeSnapshot } from '../summary.js'
import {
    checkFaultRun,
    convergenceChanges,
    nondeterministicLocations,
} from './faultInvariants.js'
import type { FaultedBoot, FaultViolation } from './faultInvariants.js'
import { planFaultRuns } from './plan.js'
import type { PlannedRun, SetTrace } from './plan.js'
import type { FaultReport, FaultRunReport } from './report.js'
import { INJECTION_KINDS } from '../../../apps/mobile/src/__upgrade__/faults/contract.js'
import type { InjectionKind } from '../../../apps/mobile/src/__upgrade__/faults/contract.js'

const producedOutput = (boot: BootResult): boolean =>
    existsSync(join(boot.request.outDir, BOOT_OUTPUT_FILE))

const bootError = (detail: string): FaultViolation[] => [
    { invariant: 'converges', kind: 'unattributed', detail },
]

export const runFaultInjection = async (input: {
    traces: readonly SetTrace[]
    cleanBoots: ReadonlyMap<string, BootResult>
    options: ReplayOptions
    context: RunContext
}): Promise<FaultReport> => {
    const { traces, cleanBoots, options, context } = input
    const startedAt = Date.now()
    let boots = 0
    const sets = new Map(traces.map(trace => [trace.set.id, trace.set]))
    const pointsByKind = Object.fromEntries(
        INJECTION_KINDS.map(kind => [kind, 0]),
    ) as Record<InjectionKind, number>
    for (const trace of traces) {
        for (const point of trace.points) pointsByKind[point.kind] += 1
    }

    const runs = planFaultRuns(traces, {
        readReasons: options.readReasons,
        pointFilter: options.pointFilter,
    })

    const plannedSetIds = [...new Set(runs.map(run => run.setId))]
    const nondeterministic = new Map<string, Set<string>>()
    await mapWithConcurrency(
        plannedSetIds,
        options.concurrency,
        async setId => {
            const set = sets.get(setId)!
            const clean = cleanBoots.get(setId)!
            const twin = await runBootOf(set.id, 'twin')
            boots += 1
            nondeterministic.set(
                setId,
                nondeterministicLocations(clean.state, twin.state),
            )
        },
    )

    async function runBootOf(
        setId: string,
        name: string,
        extra: Partial<Parameters<typeof bootRequestFor>[0]> = {},
    ): Promise<BootResult> {
        const set = sets.get(setId)!
        const seed = readSnapshot(set.dir)
        return runBoot(
            bootRequestFor({
                set,
                context,
                name,
                seedDir: null,
                signers: signersOf(summarizeSnapshot(seed)),
                probe: { dumpStops: false, fault: null },
                knownBug: null,
                ...extra,
            }),
        )
    }

    const reports = await mapWithConcurrency(
        runs,
        options.concurrency,
        async (run, index): Promise<FaultRunReport> => {
            const runStartedAt = Date.now()
            const set = sets.get(run.setId)!
            const seed = readSnapshot(set.dir)
            const before = summarizeSnapshot(seed)
            const clean = cleanBoots.get(run.setId)!
            const trace = traces.find(item => item.set.id === run.setId)!
            const point = trace.points.find(
                item => item.kind === run.kind && item.site === run.site,
            )
            const name = `run-${index}`
            const finish = (
                status: FaultRunReport['status'],
                violations: FaultViolation[],
            ): FaultRunReport => ({
                run,
                status,
                violations,
                elapsedMs: Date.now() - runStartedAt,
            })

            let faulted: FaultedBoot
            let recoverySeed: string
            if (run.stop !== null) {
                faulted = {
                    state: readSnapshot(run.stop.dir),
                    events: clean.output.probe.events.slice(
                        0,
                        point?.eventsBefore ?? 0,
                    ),
                    firedAtEvent: null,
                }
                recoverySeed = run.stop.dir
            } else {
                const boot = await runBootOf(run.setId, `${name}-faulted`, {
                    probe: { dumpStops: false, fault: run.fault },
                    knownBug: options.knownBug,
                })
                boots += 1
                if (!producedOutput(boot)) {
                    return finish(
                        'boot-error',
                        bootError(
                            boot.output.initError ??
                                'the faulted boot wrote no output',
                        ),
                    )
                }
                faulted = {
                    state: boot.state,
                    events: boot.output.probe.events,
                    firedAtEvent: boot.output.probe.firedAtEvent,
                }
                recoverySeed = join(boot.request.outDir, BOOT_STATE_DIR)
            }

            const converged =
                convergenceChanges(
                    clean.state,
                    faulted.state,
                    nondeterministic.get(run.setId) ?? new Set(),
                ).length === 0
            let recovery: BootResult | null = null
            if (!converged || run.stop !== null) {
                recovery = await runBootOf(run.setId, `${name}-recovery`, {
                    seedDir: recoverySeed,
                    knownBug: options.knownBug,
                })
                boots += 1
                if (!producedOutput(recovery)) {
                    return finish(
                        'boot-error',
                        bootError(
                            recovery.output.initError ??
                                'the recovery boot wrote no output',
                        ),
                    )
                }
            }

            const { status, violations } = checkFaultRun({
                run,
                seed,
                before,
                clean,
                nondeterministic: nondeterministic.get(run.setId) ?? new Set(),
                faulted,
                recovery,
            })
            return finish(status, violations)
        },
    )

    return {
        runs: reports,
        pointsByKind,
        boots: boots + traces.length,
        elapsedMs: Date.now() - startedAt,
    }
}

export type { PlannedRun }
