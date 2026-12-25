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
 * Everything the check does to a simulator or an emulator: build, install,
 * reset, launch, and reading back the records the app prints.
 */

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
    UPGRADE_CHECK_LOG_FILE,
    UPGRADE_CHECK_TAG,
} from '../../apps/benchmarks/src/upgrade-check/protocol.js'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const MOBILE_DIR = join(REPO_ROOT, 'apps/mobile')

export type CheckPlatform = 'ios' | 'android'

// The bench variant's identity (apps/mobile/app.config.builder.js).
export const CHECK_APP_IDS = {
    ios: 'com.algorandllc.perarn.bench',
    android: 'com.algorand.perarn',
} as const

/** Logcat's tag for `console.log` from Hermes. */
const LOGCAT_TAG = 'ReactNativeJS'
const LOGCAT_BUFFER = '16M'
const LAUNCH_GRACE_MS = 15_000

export class UpgradeCheckDeviceError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'UpgradeCheckDeviceError'
    }
}

export type BuildStep = {
    cwd: string
    command: string
    args: string[]
    env: Record<string, string>
}

/**
 * The bench variant's native shell, built in Release with the check's entry:
 * Metro reads `UPGRADE_CHECK` while the build bundles the JS.
 */
export const buildSteps = (
    platform: CheckPlatform,
    deviceId: string,
): BuildStep[] => {
    const env = { BENCH: '1', UPGRADE_CHECK: '1', APP_ENV: 'development' }
    const prebuild: BuildStep = {
        cwd: MOBILE_DIR,
        command: 'pnpm',
        args: ['exec', 'expo', 'prebuild', '--no-install'],
        env,
    }
    if (platform === 'ios') {
        return [
            prebuild,
            {
                cwd: MOBILE_DIR,
                command: 'pnpm',
                args: ['dlx', 'pod-install@1.2.1', 'ios'],
                env,
            },
            {
                cwd: MOBILE_DIR,
                command: 'pnpm',
                args: [
                    'exec',
                    'expo',
                    'run:ios',
                    '--configuration',
                    'Release',
                    '--device',
                    deviceId,
                    '--no-bundler',
                ],
                env,
            },
        ]
    }
    return [
        prebuild,
        {
            cwd: join(MOBILE_DIR, 'android'),
            command: './gradlew',
            args: [':app:installRelease'],
            env: { ...env, ANDROID_SERIAL: deviceId },
        },
    ]
}

export const pickDevice = (
    listed: readonly string[],
    requested?: string,
): string => {
    if (requested !== undefined) {
        if (!listed.includes(requested)) {
            throw new UpgradeCheckDeviceError(
                `${requested} is not a booted device (found: ${listed.join(', ') || 'none'})`,
            )
        }
        return requested
    }
    if (listed.length === 0) {
        throw new UpgradeCheckDeviceError(
            'No booted simulator or connected emulator found; boot one or pass --device',
        )
    }
    if (listed.length > 1) {
        throw new UpgradeCheckDeviceError(
            `Several devices are booted (${listed.join(', ')}); pass --device <id>`,
        )
    }
    return listed[0]
}

export type CheckDevice = {
    id: string
    /** Back to a fresh install, so a run always starts at the first phase. */
    resetAppData(): void
    launch(): void
    terminate(): void
    isRunning(): boolean
    /** The record lines this launch has printed so far. */
    readRecordLines(): string[]
}

const describeFailure = (error: unknown): string => {
    const { stderr, message } = error as { stderr?: unknown; message?: string }
    const detail = (typeof stderr === 'string' ? stderr : '').trim()
    return detail.length > 0 ? detail.slice(-500) : (message ?? String(error))
}

// A device tool that fails is the device's problem, never a migration's, so it
// surfaces as the error that makes the run exit 2.
const run = (command: string, args: string[]): string => {
    try {
        return execFileSync(command, args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 64 * 1024 * 1024,
        })
    } catch (error) {
        throw new UpgradeCheckDeviceError(
            `${command} ${args.slice(0, 3).join(' ')} failed: ${describeFailure(error)}`,
        )
    }
}

const tryRun = (command: string, args: string[]): string | undefined => {
    const result = spawnSync(command, args, {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    })
    return result.status === 0 ? result.stdout : undefined
}

const bootedSimulators = (): string[] => {
    const parsed = JSON.parse(
        run('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']),
    ) as { devices: Record<string, Array<{ udid: string; state: string }>> }
    return Object.values(parsed.devices)
        .flat()
        .filter(({ state }) => state === 'Booted')
        .map(({ udid }) => udid)
}

const connectedAndroidDevices = (): string[] =>
    run('adb', ['devices'])
        .split('\n')
        .slice(1)
        .map(line => line.trim().split(/\s+/))
        .filter(([serial, state]) => serial && state === 'device')
        .map(([serial]) => serial)

const recordLinesIn = (output: string): string[] =>
    output.split('\n').filter(line => line.includes(UPGRADE_CHECK_TAG))

const openSimulator = (udid: string): CheckDevice => {
    const bundleId = CHECK_APP_IDS.ios
    const container = (kind: 'app' | 'data'): string | undefined =>
        tryRun('xcrun', [
            'simctl',
            'get_app_container',
            udid,
            bundleId,
            kind,
        ])?.trim()
    const logFile = (): string | undefined => {
        const data = container('data')
        return data
            ? join(data, 'Documents', UPGRADE_CHECK_LOG_FILE)
            : undefined
    }

    return {
        id: udid,
        // The app container is rebuilt by an uninstall, which also drops Documents.
        resetAppData: () => {
            const app = container('app')
            if (!app) {
                throw new UpgradeCheckDeviceError(
                    `${bundleId} is not installed on ${udid}; run without --skip-build`,
                )
            }
            const copyRoot = mkdtempSync(join(tmpdir(), 'upgrade-check-app-'))
            try {
                const copy = join(copyRoot, 'Check.app')
                run('cp', ['-R', app, copy])
                run('xcrun', ['simctl', 'uninstall', udid, bundleId])
                run('xcrun', ['simctl', 'install', udid, copy])
            } finally {
                rmSync(copyRoot, { recursive: true, force: true })
            }
        },
        launch: () => {
            // The file outlives the process, so last launch's records must go
            // before the next launch's reads can start.
            const file = logFile()
            if (file && existsSync(file)) rmSync(file)
            run('xcrun', ['simctl', 'launch', udid, bundleId])
        },
        terminate: () => {
            tryRun('xcrun', ['simctl', 'terminate', udid, bundleId])
        },
        isRunning: () => {
            const listed = tryRun('xcrun', [
                'simctl',
                'spawn',
                udid,
                'launchctl',
                'list',
            ])
            return (listed ?? '').split('\n').some(line => {
                const [pid, , label] = line.split('\t')
                return (
                    pid !== undefined &&
                    pid !== '-' &&
                    (label ?? '').startsWith(`UIKitApplication:${bundleId}[`)
                )
            })
        },
        // Release builds keep console.log out of the system log, so the app
        // mirrors its records to a file in Documents.
        readRecordLines: () => {
            const file = logFile()
            return file && existsSync(file)
                ? recordLinesIn(readFileSync(file, 'utf8'))
                : []
        },
    }
}

const openEmulator = (serial: string): CheckDevice => {
    const packageName = CHECK_APP_IDS.android
    const adb = (...args: string[]): string =>
        run('adb', ['-s', serial, ...args])
    const isRunning = (): boolean =>
        (
            tryRun('adb', ['-s', serial, 'shell', 'pidof', packageName]) ?? ''
        ).trim().length > 0

    return {
        id: serial,
        resetAppData: () => {
            // `pm clear` exits 0 for a package that is not installed.
            if (!adb('shell', 'pm', 'clear', packageName).includes('Success')) {
                throw new UpgradeCheckDeviceError(
                    `${packageName} is not installed on ${serial}; run without --skip-build`,
                )
            }
        },
        launch: () => {
            // Logcat is a ring buffer that outlives the process: grow it so a
            // long phase cannot push its first records out, and empty it so
            // this launch's reads hold this launch's lines only.
            tryRun('adb', ['-s', serial, 'logcat', '-G', LOGCAT_BUFFER])
            adb('logcat', '-c')
            adb(
                'shell',
                'monkey',
                '-p',
                packageName,
                '-c',
                'android.intent.category.LAUNCHER',
                '1',
            )
            // `monkey` returns before the process is forked; reading "not
            // running" in that gap would fail a launch that is only starting.
            const deadline = Date.now() + LAUNCH_GRACE_MS
            while (!isRunning() && Date.now() < deadline) {
                spawnSync('sleep', ['0.25'])
            }
            if (!isRunning()) {
                throw new UpgradeCheckDeviceError(
                    `${packageName} did not start on ${serial}`,
                )
            }
        },
        terminate: () => {
            adb('shell', 'am', 'force-stop', packageName)
        },
        isRunning,
        readRecordLines: () =>
            recordLinesIn(adb('logcat', '-d', '-v', 'raw', '-s', LOGCAT_TAG)),
    }
}

export const openCheckDevice = (
    platform: CheckPlatform,
    requested?: string,
): CheckDevice => {
    try {
        return platform === 'ios'
            ? openSimulator(pickDevice(bootedSimulators(), requested))
            : openEmulator(pickDevice(connectedAndroidDevices(), requested))
    } catch (error) {
        if (error instanceof UpgradeCheckDeviceError) throw error
        const tool = platform === 'ios' ? 'xcrun simctl' : 'adb'
        throw new UpgradeCheckDeviceError(
            `${tool} failed while listing devices: ${error instanceof Error ? error.message : error}`,
        )
    }
}
