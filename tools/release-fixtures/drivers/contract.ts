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

// Copied into the release tag next to its driver, so it imports nothing from
// this repository and only node built-ins.

import { readFileSync } from 'node:fs'

export const ACCOUNT_KINDS = [
    'hd',
    'algo25',
    'watch',
    'ledger',
    'joint',
    'passkey',
] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

export const CAPTURE_PLATFORMS = ['ios', 'android'] as const
export type CapturePlatform = (typeof CAPTURE_PLATFORMS)[number]

export const SCENARIO_IDS = [
    'hd',
    'algo25',
    'watch',
    'ledger',
    'joint',
    'passkey',
    'mix',
] as const
export type ScenarioId = (typeof SCENARIO_IDS)[number]

export interface TestSeedRequest {
    mnemonic: string
    algo25Mnemonic: string
    algorandAddresses: readonly [string, string, string]
}

export interface CaptureRequest {
    tag: string
    platform: CapturePlatform
    scenario: ScenarioId
    kinds: readonly AccountKind[]
    testSeed: TestSeedRequest
    /** Fixed wall clock of the run, in milliseconds since the epoch. */
    clockEpochMs: number
    /** `<tag>/<platform>/<scenario>`; seeds every random draw of the run. */
    rngSeed: string
    /** Absolute directory the run writes `RUN_OUTPUT_FILE` and the database into. */
    outDir: string
    /** Absolute fixture set directory the run starts from, instead of an empty device. */
    seedDir?: string
}

/** Bytes are `{ $base64 }`; every other MMKV value is stored as its own JSON type. */
export type MmkvValue = string | number | boolean | { $base64: string }

export interface KeychainEntry {
    username: string
    password: string
    /** The options the app passed, minus `authenticationPrompt`. */
    options: Record<string, unknown>
}

export interface RunOutput {
    /** Keyed by MMKV instance id; `mmkv.default` when none was given. */
    mmkv: Record<string, Record<string, MmkvValue>>
    /** Keyed by `options.service`. */
    keychain: Record<string, KeychainEntry>
    unhandledRequests: string[]
}

/** The stored state a seeded run starts from. */
export type CaptureSeed = Pick<RunOutput, 'mmkv' | 'keychain'> & {
    databaseSql: string
}

export const RUN_OUTPUT_FILE = 'run.json'
export const RUN_DATABASE_FILE = 'pera.db'
export const REQUEST_ENV = 'RELEASE_FIXTURE_REQUEST'

export const readCaptureRequest = (): CaptureRequest => {
    const path = process.env[REQUEST_ENV]
    if (path === undefined || path === '') {
        throw new Error(`${REQUEST_ENV} is not set`)
    }
    return JSON.parse(readFileSync(path, 'utf8')) as CaptureRequest
}
