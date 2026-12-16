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

/**
 * Replays every committed fixture set through the current app's boot and
 * judges the stored bytes and LocalNet.
 *
 *   pnpm test:upgrade [--sets <dir>] [--set <id prefix>] [--concurrency <n>]
 *                     [--faults] [--read-reasons a,b] [--known-bug <name>]
 *                     [--point <site substring>] [--report <file>]
 */

import { spawn } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    BOOT_OUTPUT_FILE,
    BOOT_REQUEST_ENV,
    BOOT_STATE_DIR,
} from '../../apps/mobile/src/__upgrade__/bootContract.js'
import type {
    BootOutput,
    BootRequest,
    SignTarget,
} from '../../apps/mobile/src/__upgrade__/bootContract.js'
import { FAULT_READ_REASONS } from '../../apps/mobile/src/__upgrade__/faults/contract.js'
import type { FaultReadReason } from '../../apps/mobile/src/__upgrade__/faults/contract.js'
import { KNOWN_BUG_NAMES } from '../../apps/mobile/src/__upgrade__/faults/knownBugs.js'
import type { KnownBugName } from '../../apps/mobile/src/__upgrade__/faults/knownBugs.js'
import { readSnapshot } from '../release-fixtures/snapshot.js'
import { runFaultInjection } from './faults/runFaults.js'
import type { SetTrace } from './faults/plan.js'
import { formatFaultReport } from './faults/report.js'
import { formatViolation, checkBoot, INVARIANT_TEXT } from './invariants.js'
import type {
    BootResult,
    InvariantViolation,
    UpgradeInvariant,
} from './invariants.js'
import { assertLocalNetReachable, fundSignableAddresses } from './localnet.js'
import { listUpgradeFixtureSets } from './sets.js'
import type { UpgradeFixtureSet } from './sets.js'
import { summarizeSnapshot } from './summary.js'
import type { UpgradeSummary } from './summary.js'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const MOBILE_ROOT = join(REPO_ROOT, 'apps/mobile')
const FUNDING_MICRO_ALGOS = 5_000_000n
const STDERR_TAIL_CHARS = 2048
export const ALL_INVARIANTS: readonly UpgradeInvariant[] = Object.keys(
    INVARIANT_TEXT,
) as UpgradeInvariant[]

export class UsageError extends Error {}

export interface ReplayOptions {
    setsRoot: string
    setFilter: Nullable<string>
    concurrency: number
    faults: boolean
    readReasons: FaultReadReason[]
    knownBug: Nullable<KnownBugName>
    pointFilter: Nullable<string>
    reportPath: Nullable<string>
}

/** What every boot of one invocation shares. */
export interface RunContext {
    workDir: string
    clockEpochMs: number
}

export interface SetReport {
    setId: string
    violations: InvariantViolation[]
    elapsedMs: number
}

export const parseReplayArgs = (argv: readonly string[]): ReplayOptions => {
    const options: ReplayOptions = {
        setsRoot: join(REPO_ROOT, 'release-fixtures'),
        setFilter: null,
        concurrency: 2,
        faults: false,
        readReasons: [...FAULT_READ_REASONS],
        knownBug: null,
        pointFilter: null,
        reportPath: null,
    }
    const value = (index: number, flag: string): string => {
        const next = argv[index + 1]
        if (next === undefined || next.startsWith('--')) {
            throw new UsageError(`${flag} needs a value`)
        }
        return next
    }
    for (let index = 0; index < argv.length; index++) {
        const flag = argv[index]
        switch (flag) {
            case '--sets': {
                options.setsRoot = resolve(value(index++, flag))
                break
            }
            case '--set': {
                options.setFilter = value(index++, flag)
                break
            }
            case '--concurrency': {
                const count = Number(value(index++, flag))
                if (!Number.isInteger(count) || count < 1) {
                    throw new UsageError(
                        '--concurrency needs a positive integer',
                    )
                }
                options.concurrency = count
                break
            }
            case '--faults': {
                options.faults = true
                break
            }
            case '--read-reasons': {
                const reasons = value(index++, flag).split(',')
                const unknown = reasons.filter(
                    reason =>
                        !(FAULT_READ_REASONS as readonly string[]).includes(
                            reason,
                        ),
                )
                if (unknown.length > 0) {
                    throw new UsageError(
                        `unknown read reason ${unknown.join(', ')}; expected ${FAULT_READ_REASONS.join(', ')}`,
                    )
                }
                options.readReasons = reasons as FaultReadReason[]
                break
            }
            case '--known-bug': {
                const name = value(index++, flag)
                if (!(KNOWN_BUG_NAMES as readonly string[]).includes(name)) {
                    throw new UsageError(
                        `unknown known bug ${name}; expected ${KNOWN_BUG_NAMES.join(', ')}`,
                    )
                }
                options.knownBug = name as KnownBugName
                options.faults = true
                break
            }
            case '--point': {
                options.pointFilter = value(index++, flag)
                break
            }
            case '--report': {
                options.reportPath = resolve(value(index++, flag))
                break
            }
            default: {
                throw new UsageError(`unknown argument ${flag}`)
            }
        }
    }
    return options
}

const tail = (text: string): string => text.slice(-STDERR_TAIL_CHARS)

/** One vitest process; its output is whatever it wrote into `request.outDir`. */
export const runBoot = async (request: BootRequest): Promise<BootResult> => {
    mkdirSync(request.outDir, { recursive: true })
    const requestPath = join(request.outDir, 'request.json')
    writeFileSync(requestPath, JSON.stringify(request))
    const stderr: string[] = []
    const code = await new Promise<number | null>(resolveExit => {
        const child = spawn(
            'pnpm',
            ['exec', 'vitest', 'run', '--config', 'vitest.upgrade.config.ts'],
            {
                cwd: MOBILE_ROOT,
                env: { ...process.env, [BOOT_REQUEST_ENV]: requestPath },
            },
        )
        child.stdout.on('data', (chunk: Buffer) =>
            stderr.push(chunk.toString()),
        )
        child.stderr.on('data', (chunk: Buffer) =>
            stderr.push(chunk.toString()),
        )
        child.on('close', resolveExit)
    })
    const outputPath = join(request.outDir, BOOT_OUTPUT_FILE)
    const statePath = join(request.outDir, BOOT_STATE_DIR)
    const output: BootOutput = existsSync(outputPath)
        ? (JSON.parse(readFileSync(outputPath, 'utf8')) as BootOutput)
        : {
              initError: `the boot process exited with ${code}: ${tail(stderr.join(''))}`,
              events: [],
              signed: [],
              probe: { points: [], firedAtEvent: null, events: [] },
          }
    const state = readSnapshot(
        existsSync(statePath) ? statePath : (request.seedDir ?? request.setDir),
    )
    return { request, state, output }
}

export const signersOf = (summary: UpgradeSummary): SignTarget[] => [
    ...summary.accounts
        .filter(account => account.canSign)
        .map(account => ({
            subject: 'account' as const,
            address: account.address,
            kind: account.kind,
        })),
    ...summary.passkeyIds.map(credentialId => ({
        subject: 'passkey' as const,
        credentialId,
    })),
]

export const bootRequestFor = (input: {
    set: UpgradeFixtureSet
    context: RunContext
    name: string
    seedDir: Nullable<string>
    signers: SignTarget[]
    probe: BootRequest['probe']
    knownBug: Nullable<KnownBugName>
}): BootRequest => ({
    setId: input.set.id,
    platform: input.set.platform,
    setDir: input.set.dir,
    seedDir: input.seedDir,
    outDir: join(
        input.context.workDir,
        input.set.id.replaceAll('/', '_'),
        input.name,
    ),
    signers: input.signers,
    probe: input.probe,
    clockEpochMs: input.context.clockEpochMs,
    knownBug: input.knownBug,
})

export const replaySet = async (
    set: UpgradeFixtureSet,
    options: ReplayOptions,
    context: RunContext,
): Promise<{ report: SetReport; clean: BootResult; trace: SetTrace }> => {
    const startedAt = Date.now()
    const seed = readSnapshot(set.dir)
    const before = summarizeSnapshot(seed)
    const clean = await runBoot(
        bootRequestFor({
            set,
            context,
            name: 'clean',
            seedDir: null,
            signers: signersOf(before),
            probe: { dumpStops: options.faults, fault: null },
            knownBug: null,
        }),
    )
    const violations = checkBoot({
        before,
        seed,
        boot: clean,
        invariants: ALL_INVARIANTS,
    })
    return {
        report: {
            setId: set.id,
            violations,
            elapsedMs: Date.now() - startedAt,
        },
        clean,
        trace: { set, points: clean.output.probe.points },
    }
}

export const mapWithConcurrency = async <T, R>(
    items: readonly T[],
    limit: number,
    run: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
    const results: R[] = new Array<R>(items.length)
    let next = 0
    const worker = async (): Promise<void> => {
        while (next < items.length) {
            const index = next++
            results[index] = await run(items[index] as T, index)
        }
    }
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, worker),
    )
    return results
}

const main = async (): Promise<number> => {
    let options: ReplayOptions
    try {
        options = parseReplayArgs(process.argv.slice(2))
    } catch (error) {
        if (!(error instanceof UsageError)) throw error
        console.error(error.message)
        return 2
    }
    const startedAt = Date.now()
    try {
        await assertLocalNetReachable()
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        return 2
    }

    const sets = listUpgradeFixtureSets(options.setsRoot).filter(
        set =>
            options.setFilter === null || set.id.startsWith(options.setFilter),
    )
    if (sets.length === 0) {
        console.error('no fixture sets match')
        return 2
    }
    const addresses = sets.flatMap(set =>
        summarizeSnapshot(readSnapshot(set.dir))
            .accounts.filter(account => account.canSign)
            .map(account => account.address),
    )
    await fundSignableAddresses(addresses, FUNDING_MICRO_ALGOS)

    const context: RunContext = {
        workDir: mkdtempSync(join(tmpdir(), 'upgrade-replay-')),
        clockEpochMs: Date.now(),
    }
    try {
        const replayed = await mapWithConcurrency(
            sets,
            options.concurrency,
            set => replaySet(set, options, context),
        )
        let failed = false
        for (const { report } of replayed) {
            console.log(
                `${report.violations.length === 0 ? 'ok  ' : 'FAIL'} ${report.setId} (${report.elapsedMs} ms)`,
            )
            for (const violation of report.violations) {
                failed = true
                console.log(`     ${formatViolation(report.setId, violation)}`)
            }
        }
        console.log(`${sets.length} sets, ${Date.now() - startedAt} ms`)

        if (options.faults) {
            const report = await runFaultInjection({
                traces: replayed.map(item => item.trace),
                cleanBoots: new Map(
                    replayed.map(item => [item.report.setId, item.clean]),
                ),
                options,
                context,
            })
            console.log(formatFaultReport(report))
            if (options.reportPath !== null) {
                writeFileSync(
                    options.reportPath,
                    `${JSON.stringify(report, null, 2)}\n`,
                )
            }
            failed ||= report.runs.some(
                run => !['held', 'absorbed'].includes(run.status),
            )
        }
        return failed ? 1 : 0
    } finally {
        rmSync(context.workDir, { recursive: true, force: true })
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main().then(
        code => process.exit(code),
        (error: unknown) => {
            console.error(error)
            process.exit(1)
        },
    )
}
