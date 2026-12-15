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

// Type imports only: tools/upgrade-check reads these records on the host.

import type { Optional } from '@perawallet/wallet-core-shared'

export const UPGRADE_CHECK_TAG = '[UPGRADE-CHECK]'

/** In Documents: iOS release builds keep `console.log` out of the system log. */
export const UPGRADE_CHECK_LOG_FILE = 'upgrade-check.log'

/** Logcat cuts a longer line. */
export const MAX_RECORD_BYTES = 3500

export const UPGRADE_CHECK_PHASES = [
    'sqlite',
    'truncate-keystore',
    'truncate-default',
] as const

export type UpgradeCheckPhase = (typeof UPGRADE_CHECK_PHASES)[number]

export const nextPhase = (
    phase: UpgradeCheckPhase,
): Optional<UpgradeCheckPhase> =>
    UPGRADE_CHECK_PHASES[UPGRADE_CHECK_PHASES.indexOf(phase) + 1]

/**
 * Case ids: `sqlite/empty`, `sqlite/fixture/<tag>`, `sqlite/large`,
 * `kv/keystore`, `kv/mmkv.default`, `network/<phase>`.
 */
export type UpgradeCheckCaseRecord = {
    event: 'case'
    phase: UpgradeCheckPhase
    caseId: string
    passed: boolean
    problems: string[]
    detail: Record<string, unknown>
}

export type UpgradeCheckRecord =
    | UpgradeCheckCaseRecord
    | { event: 'phase-done'; phase: UpgradeCheckPhase; next: UpgradeCheckPhase }
    | { event: 'done'; phase: UpgradeCheckPhase }
    | { event: 'error'; phase: UpgradeCheckPhase; message: string }

const MAX_PROBLEM_CHARS = 300

const utf8CharLength = (code: number): number => {
    if (code < 128) return 1
    if (code < 2048) return 2
    if (code < 65_536) return 3
    return 4
}

const utf8Length = (value: string): number => {
    let bytes = 0
    for (const char of value) bytes += utf8CharLength(char.codePointAt(0) ?? 0)
    return bytes
}

const encode = (record: UpgradeCheckRecord): string =>
    `${UPGRADE_CHECK_TAG} ${JSON.stringify(record)}`

// A record the host can't parse would read as a launch that died, so an
// oversize one loses its detail and then its long strings, never its verdict.
const shrink = (record: UpgradeCheckRecord): UpgradeCheckRecord => {
    switch (record.event) {
        case 'case': {
            return {
                ...record,
                detail: { truncated: true },
                problems: record.problems
                    .slice(0, 10)
                    .map(problem => problem.slice(0, MAX_PROBLEM_CHARS)),
            }
        }
        case 'error': {
            return { ...record, message: record.message.slice(0, 1000) }
        }
        default: {
            return record
        }
    }
}

export const formatRecord = (record: UpgradeCheckRecord): string => {
    const line = encode(record)
    return utf8Length(line) <= MAX_RECORD_BYTES ? line : encode(shrink(record))
}

const isPhase = (value: unknown): value is UpgradeCheckPhase =>
    typeof value === 'string' &&
    (UPGRADE_CHECK_PHASES as readonly string[]).includes(value)

const isRecordOf = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const toRecord = (value: unknown): Optional<UpgradeCheckRecord> => {
    if (!isRecordOf(value) || !isPhase(value.phase)) return undefined
    const { phase } = value
    switch (value.event) {
        case 'case': {
            const { caseId, passed, problems, detail } = value
            const isShapeValid =
                typeof caseId === 'string' &&
                typeof passed === 'boolean' &&
                Array.isArray(problems) &&
                problems.every(problem => typeof problem === 'string') &&
                isRecordOf(detail)
            return isShapeValid
                ? { event: 'case', phase, caseId, passed, problems, detail }
                : undefined
        }
        case 'phase-done': {
            return isPhase(value.next)
                ? { event: 'phase-done', phase, next: value.next }
                : undefined
        }
        case 'done': {
            return { event: 'done', phase }
        }
        case 'error': {
            return typeof value.message === 'string'
                ? { event: 'error', phase, message: value.message }
                : undefined
        }
        default: {
            return undefined
        }
    }
}

/** The tag may follow a logcat prefix; anything that is not a known record is rejected. */
export const parseRecordLine = (line: string): Optional<UpgradeCheckRecord> => {
    const at = line.indexOf(UPGRADE_CHECK_TAG)
    if (at < 0) return undefined
    try {
        return toRecord(
            JSON.parse(line.slice(at + UPGRADE_CHECK_TAG.length)) as unknown,
        )
    } catch {
        return undefined
    }
}
