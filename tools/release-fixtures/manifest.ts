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

import {
    ACCOUNT_KINDS,
    CAPTURE_PLATFORMS,
    SCENARIO_IDS,
} from './drivers/contract.js'
import type {
    AccountKind,
    CapturePlatform,
    ScenarioId,
} from './drivers/contract.js'
import type { DriverId } from './drivers/index.js'
import { serializeJson } from './snapshot.js'

export interface ManifestSet {
    platform: CapturePlatform
    scenario: ScenarioId
    present: AccountKind[]
    absent: AccountKind[]
    /** Path relative to the tag directory to its `lockHash`. */
    files: Record<string, string>
}

export interface ReleaseFixtureManifest {
    formatVersion: 1
    tag: string
    /** The tag without its `v`. */
    version: string
    /** The older tag whose set this one was upgraded from; absent for a set the tag created itself. */
    from?: string
    commit: string
    capture: {
        command: 'pnpm capture:release-fixtures'
        driver: DriverId
        clockEpochMs: number
    }
    sets: ManifestSet[]
}

export class ManifestError extends Error {
    constructor(field: string, reason: string) {
        super(`manifest ${field}: ${reason}`)
        this.name = 'ManifestError'
    }
}

export const STABLE_TAG_PATTERN = /^v\d+\.\d+\.\d+$/

export const isOlderTag = (tag: string, than: string): boolean => {
    const partsOf = (value: string): number[] =>
        value.slice(1).split('.').map(Number)
    const theirs = partsOf(than)
    for (const [index, part] of partsOf(tag).entries()) {
        if (part !== theirs[index]) return part < theirs[index]
    }
    return false
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const requireString = (
    source: Record<string, unknown>,
    field: string,
    path = field,
): string => {
    const value = source[field]
    if (typeof value !== 'string' || value === '') {
        throw new ManifestError(path, 'must be a non-empty string')
    }
    return value
}

const parseKinds = (value: unknown, path: string): AccountKind[] => {
    if (!Array.isArray(value)) throw new ManifestError(path, 'must be an array')
    return value.map(kind => {
        if (!ACCOUNT_KINDS.includes(kind as AccountKind)) {
            throw new ManifestError(
                path,
                `unknown account kind ${String(kind)}`,
            )
        }
        return kind as AccountKind
    })
}

/** The part of a set every manifest kind shares; `path` names it in errors. */
export const parseSetBase = (
    value: unknown,
    path: string,
): Omit<ManifestSet, 'scenario'> => {
    if (!isRecord(value)) throw new ManifestError(path, 'must be an object')
    const platform = requireString(value, 'platform', `${path}.platform`)
    if (!CAPTURE_PLATFORMS.includes(platform as CapturePlatform)) {
        throw new ManifestError(
            `${path}.platform`,
            `unknown platform ${platform}`,
        )
    }
    const present = parseKinds(value.present, `${path}.present`)
    const absent = parseKinds(value.absent, `${path}.absent`)
    const isPartition =
        present.length + absent.length === ACCOUNT_KINDS.length &&
        ACCOUNT_KINDS.every(
            kind => present.includes(kind) !== absent.includes(kind),
        )
    if (!isPartition) {
        throw new ManifestError(
            `${path}.present`,
            'present and absent must partition the account kinds',
        )
    }
    if (!isRecord(value.files)) {
        throw new ManifestError(`${path}.files`, 'must be an object')
    }
    const files: Record<string, string> = {}
    for (const [file, hash] of Object.entries(value.files)) {
        if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
            throw new ManifestError(`${path}.files.${file}`, 'must be a sha256')
        }
        files[file] = hash
    }
    return {
        platform: platform as CapturePlatform,
        present,
        absent,
        files,
    }
}

const parseSet = (value: unknown, index: number): ManifestSet => {
    const path = `sets[${index}]`
    const base = parseSetBase(value, path)
    const scenario = requireString(
        value as Record<string, unknown>,
        'scenario',
        `${path}.scenario`,
    )
    if (!SCENARIO_IDS.includes(scenario as ScenarioId)) {
        throw new ManifestError(
            `${path}.scenario`,
            `unknown scenario ${scenario}`,
        )
    }
    return { ...base, scenario: scenario as ScenarioId }
}

/** The JSON object of a manifest of the one format version there is. */
export const parseManifestRoot = (raw: string): Record<string, unknown> => {
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        throw new ManifestError('(root)', 'is not valid JSON')
    }
    if (!isRecord(parsed))
        throw new ManifestError('(root)', 'must be an object')
    if (parsed.formatVersion !== 1) {
        throw new ManifestError('formatVersion', 'must be 1')
    }
    return parsed
}

const parseFrom = (value: unknown, tag: string): string | undefined => {
    if (value === undefined) return undefined
    const isOlder =
        typeof value === 'string' &&
        STABLE_TAG_PATTERN.test(value) &&
        isOlderTag(value, tag)
    if (!isOlder) {
        throw new ManifestError(
            'from',
            `must be a stable release tag older than ${tag}`,
        )
    }
    return value
}

export const parseManifest = (raw: string): ReleaseFixtureManifest => {
    const parsed = parseManifestRoot(raw)
    const tag = requireString(parsed, 'tag')
    const version = requireString(parsed, 'version')
    if (tag !== `v${version}`) {
        throw new ManifestError(
            'version',
            `must be the tag without its "v" (${tag})`,
        )
    }
    const from = parseFrom(parsed.from, tag)
    const commit = requireString(parsed, 'commit')
    if (!/^[0-9a-f]{40}$/.test(commit)) {
        throw new ManifestError('commit', 'must be 40 hex characters')
    }
    const capture = parsed.capture
    if (!isRecord(capture))
        throw new ManifestError('capture', 'must be an object')
    if (capture.command !== 'pnpm capture:release-fixtures') {
        throw new ManifestError(
            'capture.command',
            'must name the capture script',
        )
    }
    const driver = requireString(capture, 'driver', 'capture.driver')
    if (
        typeof capture.clockEpochMs !== 'number' ||
        !Number.isInteger(capture.clockEpochMs)
    ) {
        throw new ManifestError('capture.clockEpochMs', 'must be an integer')
    }
    if (!Array.isArray(parsed.sets)) {
        throw new ManifestError('sets', 'must be an array')
    }
    return {
        formatVersion: 1,
        tag,
        version,
        ...(from === undefined ? {} : { from }),
        commit,
        capture: {
            command: 'pnpm capture:release-fixtures',
            driver: driver as DriverId,
            clockEpochMs: capture.clockEpochMs,
        },
        sets: parsed.sets.map(parseSet),
    }
}

export const serializeManifest = (manifest: ReleaseFixtureManifest): string =>
    serializeJson(manifest)
