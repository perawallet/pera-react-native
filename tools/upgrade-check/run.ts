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
 * Runs the device checks of the SQLite migrations and of a truncated MMKV
 * file, on a booted iOS simulator or Android emulator.
 *
 *   tsx tools/upgrade-check/run.ts <ios|android> [--device <id>] [--skip-build]
 *       [--out <dir>] [--timeout <seconds>]
 *
 * It builds and installs the bench variant with `UPGRADE_CHECK=1`, resets the
 * app's data, then launches it once per phase, reading the records the app
 * prints until it reports `phase-done` or `done`. Exit 0: every case passed.
 * 1: a case failed, a launch died or timed out, or the build failed. 2: usage
 * or device error.
 */

import { spawnSync } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    nextPhase,
    parseRecordLine,
    type UpgradeCheckPhase,
    type UpgradeCheckRecord,
} from '../../apps/benchmarks/src/upgrade-check/protocol.js'
import {
    UpgradeCheckDeviceError,
    buildSteps,
    openCheckDevice,
    type CheckPlatform,
} from './device.js'

const FIXTURES_DIR = resolve(import.meta.dirname, '../../release-fixtures')
const DEFAULT_LAUNCH_TIMEOUT_SECONDS = 900
const POLL_INTERVAL_MS = 2000

export class UpgradeCheckArgsError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'UpgradeCheckArgsError'
    }
}

export type UpgradeCheckOptions = {
    platform: CheckPlatform
    device?: string
    skipBuild: boolean
    outDir?: string
    launchTimeoutMs: number
}

export const parseUpgradeCheckArgs = (
    argv: readonly string[],
): UpgradeCheckOptions => {
    let platform: string | undefined
    let device: string | undefined
    let skipBuild = false
    let outDir: string | undefined
    let timeoutSeconds = DEFAULT_LAUNCH_TIMEOUT_SECONDS

    const valueOf = (flag: string, index: number): string => {
        const value = argv[index]
        if (value === undefined || value.startsWith('--')) {
            throw new UpgradeCheckArgsError(`${flag} needs a value`)
        }
        return value
    }

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (arg === '--device') {
            device = valueOf(arg, ++i)
        } else if (arg === '--skip-build') {
            skipBuild = true
        } else if (arg === '--out') {
            outDir = valueOf(arg, ++i)
        } else if (arg === '--timeout') {
            timeoutSeconds = Number(valueOf(arg, ++i))
            if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
                throw new UpgradeCheckArgsError(
                    '--timeout needs a number of seconds above zero',
                )
            }
        } else if (arg.startsWith('--')) {
            throw new UpgradeCheckArgsError(`unknown argument: ${arg}`)
        } else if (platform === undefined) {
            platform = arg
        } else {
            throw new UpgradeCheckArgsError(`unexpected argument: ${arg}`)
        }
    }
    if (platform !== 'ios' && platform !== 'android') {
        throw new UpgradeCheckArgsError(
            'the platform, ios or android, is required',
        )
    }
    return {
        platform,
        ...(device === undefined ? {} : { device }),
        skipBuild,
        ...(outDir === undefined ? {} : { outDir }),
        launchTimeoutMs: timeoutSeconds * 1000,
    }
}

// mkdtemp makes a fresh owner-only folder, so nothing else on the machine can plant or read the report.
const prepareOutDir = (options: UpgradeCheckOptions): string => {
    if (options.outDir === undefined) {
        return mkdtempSync(join(tmpdir(), `upgrade-check-${options.platform}-`))
    }
    mkdirSync(options.outDir, { recursive: true })
    return options.outDir
}

export type UpgradeCheckVerdict = { passed: boolean; lines: string[] }

const isTerminal = (record: UpgradeCheckRecord): boolean =>
    record.event !== 'case'

// The phase a launch was running when it stopped reporting.
const unfinishedPhase = (
    records: readonly UpgradeCheckRecord[],
): UpgradeCheckPhase => {
    const last = records.at(-1)
    if (last === undefined) return 'sqlite'
    return last.event === 'phase-done' ? last.next : last.phase
}

/**
 * The cases a finished run reports. The fixture tags are the release-fixtures
 * directories that have a `mix` dump for the platform, which is what the app's
 * fixture list is pinned to.
 */
export const expectedCaseIds = (
    platform: CheckPlatform,
    fixturesDir: string = FIXTURES_DIR,
): string[] => {
    const tags = readdirSync(fixturesDir)
        .filter(tag =>
            existsSync(join(fixturesDir, tag, platform, 'mix', 'database.sql')),
        )
        .sort()
    const phases: UpgradeCheckPhase[] = []
    for (
        let phase: UpgradeCheckPhase | undefined = 'sqlite';
        phase !== undefined;
        phase = nextPhase(phase)
    ) {
        phases.push(phase)
    }
    return [
        'sqlite/empty',
        ...tags.map(tag => `sqlite/fixture/${tag}`),
        'sqlite/large',
        'kv/keystore',
        'kv/mmkv.default',
        ...phases.map(phase => `network/${phase}`),
    ]
}

/**
 * `isComplete` is false when a launch died or timed out before its last record.
 * `expectedCases`, when given, makes a run that reports `done` fail for a case
 * it never reported: a record lost on the way to the host must not read as a pass.
 */
export const summarizeRecords = (
    records: readonly UpgradeCheckRecord[],
    isComplete: boolean,
    expectedCases: readonly string[] = [],
): UpgradeCheckVerdict => {
    const lines: string[] = []
    let passed = true
    for (const record of records) {
        if (record.event === 'case') {
            lines.push(
                `${record.passed ? 'PASS' : 'FAIL'} ${record.caseId}${record.problems.map(problem => `\n     ${problem}`).join('')}`,
            )
            if (!record.passed) passed = false
        } else if (record.event === 'error') {
            lines.push(`ERROR ${record.phase}: ${record.message}`)
            passed = false
        }
    }
    if (!isComplete) {
        lines.push(
            `FAIL phase ${unfinishedPhase(records)} ended before its last record`,
        )
        passed = false
    } else if (
        !records.some(
            record => record.event === 'done' || record.event === 'error',
        )
    ) {
        lines.push('FAIL the run never reported done')
        passed = false
    } else if (!records.some(record => record.event === 'error')) {
        const reported = new Set(
            records.flatMap(record =>
                record.event === 'case' ? [record.caseId] : [],
            ),
        )
        for (const caseId of expectedCases) {
            if (reported.has(caseId)) continue
            lines.push(`FAIL ${caseId} was never reported`)
            passed = false
        }
    }
    return { passed, lines }
}

const sleep = (ms: number): Promise<void> =>
    new Promise(done => setTimeout(done, ms))

const recordsOf = (lines: readonly string[]): UpgradeCheckRecord[] =>
    lines.flatMap(line => parseRecordLine(line) ?? [])

export type LaunchResult = {
    records: UpgradeCheckRecord[]
    isTerminal: boolean
}

export const waitForLaunch = async (
    readLines: () => string[],
    isRunning: () => boolean,
    timeoutMs: number,
): Promise<LaunchResult> => {
    // A device log is a ring buffer: a later read can have lost the lines an
    // earlier one saw, so lines are kept across reads, first seen first.
    const seen = new Set<string>()
    const kept: string[] = []
    const read = (): UpgradeCheckRecord[] => {
        for (const line of readLines()) {
            if (seen.has(line)) continue
            seen.add(line)
            kept.push(line)
        }
        return recordsOf(kept)
    }

    const deadline = Date.now() + timeoutMs
    for (;;) {
        const records = read()
        if (records.some(isTerminal)) return { records, isTerminal: true }
        if (!isRunning()) {
            // One more read: the last records can land as the process exits.
            const final = read()
            return { records: final, isTerminal: final.some(isTerminal) }
        }
        if (Date.now() >= deadline) return { records, isTerminal: false }
        await sleep(POLL_INTERVAL_MS)
    }
}

const runBuild = (options: UpgradeCheckOptions, deviceId: string): boolean => {
    for (const step of buildSteps(options.platform, deviceId)) {
        console.log(`$ ${step.command} ${step.args.join(' ')}`)
        const { status } = spawnSync(step.command, step.args, {
            cwd: step.cwd,
            env: { ...process.env, ...step.env },
            stdio: 'inherit',
        })
        if (status !== 0) {
            console.error(`${step.command} ${step.args[0] ?? ''} failed`)
            return false
        }
    }
    return true
}

const reportDeviceError = (error: unknown): number => {
    if (error instanceof UpgradeCheckDeviceError) {
        console.error(error.message)
        return 2
    }
    throw error
}

type Driven = { records: UpgradeCheckRecord[]; isComplete: boolean }

const driveLaunches = async (
    device: ReturnType<typeof openCheckDevice>,
    launchTimeoutMs: number,
): Promise<Driven> => {
    device.resetAppData()

    const records: UpgradeCheckRecord[] = []
    for (;;) {
        device.launch()
        const launch = await waitForLaunch(
            device.readRecordLines,
            device.isRunning,
            launchTimeoutMs,
        )
        device.terminate()
        records.push(...launch.records)

        if (!launch.isTerminal) return { records, isComplete: false }
        if (launch.records.at(-1)?.event === 'phase-done') continue
        // `done` or `error`: an error ends the run, since its phase can't be trusted to have left a usable start for the next.
        return { records, isComplete: true }
    }
}

export const runUpgradeCheck = async (
    options: UpgradeCheckOptions,
): Promise<number> => {
    let device: ReturnType<typeof openCheckDevice>
    try {
        device = openCheckDevice(options.platform, options.device)
    } catch (error) {
        return reportDeviceError(error)
    }
    console.log(`Running the upgrade check on ${options.platform} ${device.id}`)

    if (!options.skipBuild && !runBuild(options, device.id)) return 1

    let driven: Driven
    try {
        driven = await driveLaunches(device, options.launchTimeoutMs)
    } catch (error) {
        return reportDeviceError(error)
    }
    const { records, isComplete } = driven

    const verdict = summarizeRecords(
        records,
        isComplete,
        expectedCaseIds(options.platform),
    )
    const outDir = prepareOutDir(options)
    const reportPath = join(outDir, 'report.json')
    writeFileSync(
        reportPath,
        JSON.stringify(
            {
                platform: options.platform,
                device: device.id,
                passed: verdict.passed,
                lines: verdict.lines,
                records,
            },
            null,
            2,
        ),
    )
    for (const line of verdict.lines) console.log(line)
    console.log(
        `${verdict.passed ? 'Passed' : 'Failed'}; report in ${resolve(reportPath)}`,
    )
    return verdict.passed ? 0 : 1
}

const main = async (): Promise<number> => {
    let options: UpgradeCheckOptions
    try {
        options = parseUpgradeCheckArgs(process.argv.slice(2))
    } catch (error) {
        console.error(error instanceof Error ? error.message : error)
        console.error(
            'usage: pnpm test:upgrade-device <ios|android> [--device <id>] [--skip-build] [--out <dir>] [--timeout <seconds>]',
        )
        return 2
    }
    return runUpgradeCheck(options)
}

if (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    process.exitCode = await main()
}
