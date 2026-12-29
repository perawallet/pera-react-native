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
 * Captures the persisted state a release tag writes, by booting the tag's own
 * code headless in a temporary worktree.
 *
 *   tsx tools/release-fixtures/capture.ts --tag vX.Y.Z [--from vA.B.C]
 *                                         [--verify] [--out <dir>]
 *
 * Without `--verify` it writes `<out>/<tag>/` and refuses to overwrite one;
 * with it, it captures again and lists every file that differs. `--from` boots
 * the tag over the committed set of an older one instead of creating accounts,
 * and writes `<out>/stepped/<from>-to-<tag>/`.
 */

import { execFileSync, spawnSync } from 'node:child_process'
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { lockHash } from '../../lanekeep/shared/migration-lock.js'
import { accountKindsOf } from './accountKinds.js'
import { compareSets, listFiles } from './compareSets.js'
import { driverForTag, UnsupportedTagError } from './drivers/index.js'
import {
    ACCOUNT_KINDS,
    CAPTURE_PLATFORMS,
    RUN_DATABASE_FILE,
    RUN_OUTPUT_FILE,
    REQUEST_ENV,
} from './drivers/contract.js'
import type { CaptureRequest, RunOutput } from './drivers/contract.js'
import { readSnapshotRecords } from './keystoreRecords.js'
import {
    STABLE_TAG_PATTERN,
    isOlderTag,
    serializeManifest,
} from './manifest.js'
import type { ManifestSet, ReleaseFixtureManifest } from './manifest.js'
import { SCENARIOS } from './scenarios.js'
import { dumpSqlite } from './sqlDump.js'
import { writeSnapshot } from './snapshot.js'
import type { CapturedSnapshot } from './snapshot.js'
import {
    TEST_SEED_ALGO25_MNEMONIC,
    TEST_SEED_ALGORAND_ADDRESSES,
    TEST_SEED_ENTROPY_HEX,
    TEST_SEED_MNEMONIC,
} from './testSeed.js'
import { testSeedViolations } from './testSeedMaterial.js'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const DEFAULT_OUT = 'release-fixtures'

export class CaptureArgsError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'CaptureArgsError'
    }
}

export class ExistingSetError extends Error {
    constructor(dir: string) {
        super(
            `${dir} already exists; a committed set is never overwritten. Run with --verify to compare a fresh capture against it`,
        )
        this.name = 'ExistingSetError'
    }
}

/** Moves a finished set into place without ever merging into or replacing one that appeared meanwhile. */
export const publishSet = (stagingSet: string, setDir: string): void => {
    if (existsSync(setDir)) throw new ExistingSetError(setDir)
    mkdirSync(resolve(setDir, '..'), { recursive: true })
    try {
        renameSync(stagingSet, setDir)
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
        // staging sits on another filesystem
        cpSync(stagingSet, setDir, {
            recursive: true,
            errorOnExist: true,
            force: false,
        })
    }
}

export class CaptureRunError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'CaptureRunError'
    }
}

export interface CaptureOptions {
    tag: string
    /** The older tag whose committed set the boot starts from; null creates the accounts. */
    from: Nullable<string>
    isVerify: boolean
    /** Directory the tag's set lives under; relative paths are from the repository root. */
    outRoot: string
}

/** Where a capture's set lives under the output directory. */
export const setPathOf = ({
    tag,
    from,
}: Pick<CaptureOptions, 'tag' | 'from'>): string =>
    from === null ? tag : `stepped/${from}-to-${tag}`

export const parseCaptureArgs = (argv: readonly string[]): CaptureOptions => {
    let tag: string | undefined
    let from: Nullable<string> = null
    let isVerify = false
    let outRoot = DEFAULT_OUT
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]
        if (arg === '--tag') {
            tag = argv[++i]
            if (tag === undefined)
                throw new CaptureArgsError('--tag needs a value')
        } else if (arg === '--from') {
            const value = argv[++i]
            if (value === undefined)
                throw new CaptureArgsError('--from needs a value')
            from = value
        } else if (arg === '--verify') {
            isVerify = true
        } else if (arg === '--out') {
            const value = argv[++i]
            if (value === undefined)
                throw new CaptureArgsError('--out needs a directory')
            outRoot = value
        } else {
            throw new CaptureArgsError(`unknown argument: ${arg}`)
        }
    }
    if (tag === undefined) {
        throw new CaptureArgsError('--tag vX.Y.Z is required')
    }
    if (!STABLE_TAG_PATTERN.test(tag)) {
        throw new CaptureArgsError(
            `--tag must be a stable release tag like v8.0.0, got ${tag}`,
        )
    }
    if (
        from !== null &&
        !(STABLE_TAG_PATTERN.test(from) && isOlderTag(from, tag))
    ) {
        throw new CaptureArgsError(
            `--from must be a stable release tag older than ${tag}, got ${from}`,
        )
    }
    return { tag, from, isVerify, outRoot }
}

/**
 * The environment a capture runs in. `APP_ENV`, `CHAINS` and the like change
 * what `generate-config.sh` writes, so nothing is inherited beyond what the
 * toolchain needs to start.
 */
export const sanitizedEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => {
    const kept: NodeJS.ProcessEnv = {}
    for (const name of ['PATH', 'HOME', 'TMPDIR']) {
        const value = env[name]
        if (value !== undefined) kept[name] = value
    }
    return { ...kept, CI: '1', TZ: 'UTC', LANG: 'C.UTF-8' }
}

const git = (args: string[]): string =>
    execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()

const run = (
    label: string,
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
): string => {
    console.log(`  ${label}`)
    const result = spawnSync(command, args, {
        cwd,
        env,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    })
    const output = `${result.stdout}${result.stderr}`
    if (result.status !== 0) {
        const tail = output.split('\n').slice(-40).join('\n')
        throw new CaptureRunError(`${label} failed:\n${tail}`)
    }
    return output
}

const readRunOutput = (outDir: string): RunOutput =>
    JSON.parse(readFileSync(join(outDir, RUN_OUTPUT_FILE), 'utf8')) as RunOutput

const buildSet = (
    stagingSet: string,
    platform: CaptureRequest['platform'],
    scenario: (typeof SCENARIOS)[number],
    outDir: string,
): ManifestSet => {
    const output = readRunOutput(outDir)
    const label = `${platform}/${scenario.id}`
    if (output.unhandledRequests.length > 0) {
        throw new CaptureRunError(
            `${label} made requests nothing mocks:\n${output.unhandledRequests.join('\n')}`,
        )
    }
    const snapshot: CapturedSnapshot = {
        mmkv: output.mmkv,
        keychain: output.keychain,
        databaseSql: dumpSqlite(join(outDir, RUN_DATABASE_FILE)),
    }
    const records = readSnapshotRecords(snapshot)
    const found = accountKindsOf(snapshot, records)
    if (found.join() !== scenario.kinds.join()) {
        throw new CaptureRunError(
            `${label} holds ${found.join(', ') || 'no accounts'}, expected ${scenario.kinds.join(', ')}`,
        )
    }
    const violations = testSeedViolations(records, TEST_SEED_ENTROPY_HEX)
    if (violations.length > 0) {
        throw new CaptureRunError(
            `${label} holds key material outside the test seed:\n${violations.join('\n')}`,
        )
    }

    const dir = join(stagingSet, platform, scenario.id)
    const written = writeSnapshot(dir, snapshot)
    const files: Record<string, string> = {}
    for (const file of written) {
        files[`${platform}/${scenario.id}/${file}`] = lockHash(
            readFileSync(join(dir, file), 'utf8'),
        )
    }
    return {
        platform,
        scenario: scenario.id,
        present: found,
        absent: ACCOUNT_KINDS.filter(kind => !found.includes(kind)),
        files,
    }
}

/** Boots `options.tag`'s code once per platform and scenario; see the file header. */
export const captureRelease = async (
    options: CaptureOptions,
): Promise<{ setDir: string; differences: string[] }> => {
    const { tag, from, isVerify } = options
    const driver = driverForTag(tag)
    const setDir = resolve(REPO_ROOT, options.outRoot, setPathOf(options))
    // A stepped set starts from committed bytes wherever its own output goes.
    const fromDir = from === null ? null : resolve(REPO_ROOT, DEFAULT_OUT, from)
    if (fromDir !== null && !existsSync(join(fromDir, 'manifest.json'))) {
        throw new CaptureArgsError(`${from} is not captured at ${fromDir}`)
    }
    if (isVerify && !existsSync(setDir)) {
        throw new CaptureArgsError(
            `${setDir} does not exist; nothing to verify`,
        )
    }
    if (!isVerify && existsSync(setDir)) throw new ExistingSetError(setDir)

    const commit = git(['rev-parse', `${tag}^{commit}`])
    const clockEpochMs =
        Number(git(['show', '-s', '--format=%ct', commit])) * 1000
    const staging = mkdtempSync(join(tmpdir(), `pera-release-fixtures-${tag}-`))
    const worktree = join(staging, 'worktree')
    const env = sanitizedEnv(process.env)
    const cleanUp = (): void => {
        try {
            git(['worktree', 'remove', '--force', worktree])
        } catch {
            // never added, or already gone
        }
        rmSync(staging, { recursive: true, force: true })
        try {
            git(['worktree', 'prune'])
        } catch {
            // a failed prune leaves only a stale entry
        }
    }
    const onSignal = (signal: NodeJS.Signals): void => {
        cleanUp()
        process.exit(signal === 'SIGINT' ? 130 : 143)
    }
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)

    try {
        console.log(
            `Capturing ${tag} (${commit.slice(0, 10)}) with ${driver.id}`,
        )
        git(['worktree', 'add', '--detach', worktree, commit])
        const mobile = join(worktree, 'apps', 'mobile')
        run(
            'pnpm install --frozen-lockfile',
            'pnpm',
            ['install', '--frozen-lockfile'],
            worktree,
            env,
        )
        run(
            'generate config',
            'bash',
            ['tools/dev/generate-config.sh'],
            worktree,
            env,
        )
        run(
            'build the packages the app imports',
            'pnpm',
            ['exec', 'turbo', 'run', 'build', '--filter=mobile^...'],
            worktree,
            env,
        )

        const driverTarget = join(mobile, 'release-fixture-driver')
        mkdirSync(driverTarget, { recursive: true })
        const driversDir = join(import.meta.dirname, 'drivers')
        cpSync(
            join(driversDir, 'contract.ts'),
            join(driverTarget, 'contract.ts'),
        )
        cpSync(join(driversDir, driver.id), join(driverTarget, driver.id), {
            recursive: true,
        })

        const stagingSet = join(staging, 'set', tag)
        const sets: ManifestSet[] = []
        for (const platform of CAPTURE_PLATFORMS) {
            for (const scenario of SCENARIOS) {
                const id = `${platform}-${scenario.id}`
                const outDir = join(staging, 'runs', platform, scenario.id)
                mkdirSync(outDir, { recursive: true })
                const request: CaptureRequest = {
                    tag,
                    platform,
                    scenario: scenario.id,
                    kinds: scenario.kinds,
                    testSeed: {
                        mnemonic: TEST_SEED_MNEMONIC,
                        algo25Mnemonic: TEST_SEED_ALGO25_MNEMONIC,
                        algorandAddresses: TEST_SEED_ALGORAND_ADDRESSES,
                    },
                    clockEpochMs,
                    // Its own draws, so that the second release does not
                    // repeat the ids and keys the first one made.
                    rngSeed: `${from === null ? tag : `${from}-to-${tag}`}/${platform}/${scenario.id}`,
                    outDir,
                    ...(fromDir === null
                        ? {}
                        : { seedDir: join(fromDir, platform, scenario.id) }),
                }
                const requestPath = join(staging, `${id}.request.json`)
                writeFileSync(requestPath, JSON.stringify(request))
                run(
                    `capture ${platform}/${scenario.id}`,
                    'pnpm',
                    [
                        'exec',
                        'vitest',
                        'run',
                        '--config',
                        `release-fixture-driver/${driver.id}/vitest.config.ts`,
                    ],
                    mobile,
                    { ...env, [REQUEST_ENV]: requestPath },
                )
                sets.push(buildSet(stagingSet, platform, scenario, outDir))
            }
        }

        const manifest: ReleaseFixtureManifest = {
            formatVersion: 1,
            tag,
            version: tag.slice(1),
            ...(from === null ? {} : { from }),
            commit,
            capture: {
                command: 'pnpm capture:release-fixtures',
                driver: driver.id,
                clockEpochMs,
            },
            sets,
        }
        writeFileSync(
            join(stagingSet, 'manifest.json'),
            serializeManifest(manifest),
        )

        if (isVerify) {
            return { setDir, differences: compareSets(setDir, stagingSet) }
        }
        publishSet(stagingSet, setDir)
        return { setDir, differences: [] }
    } finally {
        process.removeListener('SIGINT', onSignal)
        process.removeListener('SIGTERM', onSignal)
        cleanUp()
    }
}

const main = async (): Promise<number> => {
    let options: CaptureOptions
    try {
        options = parseCaptureArgs(process.argv.slice(2))
    } catch (error) {
        console.error(error instanceof Error ? error.message : error)
        console.error(
            'usage: pnpm capture:release-fixtures --tag vX.Y.Z [--from vA.B.C] [--verify] [--out <dir>]',
        )
        return 2
    }
    try {
        const { setDir, differences } = await captureRelease(options)
        const name = setPathOf(options)
        if (options.isVerify) {
            if (differences.length === 0) {
                console.log(`${name}: a fresh capture matches ${setDir}`)
                return 0
            }
            console.error(`${name}: a fresh capture differs from ${setDir}:`)
            for (const line of differences) console.error(`  ${line}`)
            return 1
        }
        const manifest = join(options.outRoot, name, 'manifest.json')
        console.log(`Wrote ${setDir} (${listFiles(setDir).length} files)`)
        console.log('Lock it with:')
        console.log(`  pnpm lock:migrations --fixture ${manifest}`)
        return 0
    } catch (error) {
        console.error(error instanceof Error ? error.message : error)
        if (
            error instanceof UnsupportedTagError ||
            error instanceof CaptureArgsError ||
            error instanceof ExistingSetError
        ) {
            return 2
        }
        return 1
    }
}

if (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(process.argv[1]).href
) {
    process.exitCode = await main()
}
