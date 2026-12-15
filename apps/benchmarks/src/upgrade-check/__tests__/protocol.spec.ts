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

import { describe, expect, it } from 'vitest'
import {
    MAX_RECORD_BYTES,
    UPGRADE_CHECK_TAG,
    formatRecord,
    nextPhase,
    parseRecordLine,
    type UpgradeCheckRecord,
} from '../protocol'

const passedCase: UpgradeCheckRecord = {
    event: 'case',
    phase: 'sqlite',
    caseId: 'sqlite/empty',
    passed: true,
    problems: [],
    detail: { elapsedMs: 12 },
}

describe('formatRecord and parseRecordLine', () => {
    it.each<UpgradeCheckRecord>([
        passedCase,
        { event: 'phase-done', phase: 'sqlite', next: 'truncate-keystore' },
        { event: 'done', phase: 'truncate-default' },
        { event: 'error', phase: 'sqlite', message: 'boom' },
    ])('round-trips a %s record', record => {
        expect(parseRecordLine(formatRecord(record))).toEqual(record)
    })

    it('finds the tag after a logcat prefix', () => {
        const line = `12-14 10:00:00.000  4242  4271 I ReactNativeJS: ${formatRecord(passedCase)}`

        expect(parseRecordLine(line)).toEqual(passedCase)
    })

    it.each([
        ['no tag', 'plain log line'],
        ['bad JSON', `${UPGRADE_CHECK_TAG} {not json`],
        [
            'an unknown event',
            `${UPGRADE_CHECK_TAG} {"event":"x","phase":"sqlite"}`,
        ],
        [
            'an unknown phase',
            `${UPGRADE_CHECK_TAG} {"event":"done","phase":"later"}`,
        ],
        [
            'a case without a verdict',
            `${UPGRADE_CHECK_TAG} {"event":"case","phase":"sqlite","caseId":"a","problems":[],"detail":{}}`,
        ],
        [
            'a phase-done with an unknown next phase',
            `${UPGRADE_CHECK_TAG} {"event":"phase-done","phase":"sqlite","next":"later"}`,
        ],
    ])('rejects %s', (_label, line) => {
        expect(parseRecordLine(line)).toBeUndefined()
    })

    it('replaces the detail of an oversize record and keeps its verdict', () => {
        const oversize: UpgradeCheckRecord = {
            ...passedCase,
            passed: false,
            problems: ['too slow'],
            detail: { rows: 'x'.repeat(MAX_RECORD_BYTES) },
        }

        const line = formatRecord(oversize)

        expect(line.length).toBeLessThanOrEqual(MAX_RECORD_BYTES)
        expect(parseRecordLine(line)).toEqual({
            ...oversize,
            detail: { truncated: true },
        })
    })
})

describe('nextPhase', () => {
    it('walks sqlite, the keystore, then the default instance, and ends', () => {
        expect(nextPhase('sqlite')).toBe('truncate-keystore')
        expect(nextPhase('truncate-keystore')).toBe('truncate-default')
        expect(nextPhase('truncate-default')).toBeUndefined()
    })
})
