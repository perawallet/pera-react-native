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
import type { UpgradeCheckRecord } from '../../../apps/benchmarks/src/upgrade-check/protocol.js'
import {
    UpgradeCheckArgsError,
    parseUpgradeCheckArgs,
    summarizeRecords,
} from '../run.js'

describe('parseUpgradeCheckArgs', () => {
    it('takes the platform and defaults the rest', () => {
        const options = parseUpgradeCheckArgs(['ios'], { TMPDIR: '/work/tmp' })

        expect(options).toMatchObject({
            platform: 'ios',
            skipBuild: false,
            launchTimeoutMs: 900_000,
        })
        expect(options.device).toBeUndefined()
        expect(options.outDir).toMatch(/^\/work\/tmp\/upgrade-check-ios-\d+$/)
    })

    it('reads every flag', () => {
        expect(
            parseUpgradeCheckArgs(
                [
                    'android',
                    '--device',
                    'emulator-5554',
                    '--skip-build',
                    '--out',
                    '/results',
                    '--timeout',
                    '60',
                ],
                {},
            ),
        ).toEqual({
            platform: 'android',
            device: 'emulator-5554',
            skipBuild: true,
            outDir: '/results',
            launchTimeoutMs: 60_000,
        })
    })

    it.each([
        ['no platform', [], /platform/],
        ['an unknown platform', ['web'], /platform/],
        ['an unknown flag', ['ios', '--fast'], /unknown argument: --fast/],
        ['a flag with no value', ['ios', '--device'], /--device needs a value/],
        ['a second platform', ['ios', 'android'], /unexpected argument/],
        ['a timeout of zero', ['ios', '--timeout', '0'], /--timeout/],
    ])('rejects %s', (_label, argv, message) => {
        expect(() => parseUpgradeCheckArgs(argv, {})).toThrow(
            UpgradeCheckArgsError,
        )
        expect(() => parseUpgradeCheckArgs(argv, {})).toThrow(message)
    })
})

const caseRecord = (
    caseId: string,
    passed: boolean,
    problems: string[] = [],
): UpgradeCheckRecord => ({
    event: 'case',
    phase: 'sqlite',
    caseId,
    passed,
    problems,
    detail: {},
})

describe('summarizeRecords', () => {
    it('passes when every case passed and the run reported done', () => {
        const verdict = summarizeRecords(
            [
                caseRecord('sqlite/empty', true),
                {
                    event: 'phase-done',
                    phase: 'sqlite',
                    next: 'truncate-keystore',
                },
                { event: 'done', phase: 'truncate-default' },
            ],
            true,
        )

        expect(verdict).toEqual({
            passed: true,
            lines: ['PASS sqlite/empty'],
        })
    })

    it('fails on a case that failed and prints its problems', () => {
        const verdict = summarizeRecords(
            [
                caseRecord('sqlite/large', false, ['launch took 12000 ms']),
                { event: 'done', phase: 'truncate-default' },
            ],
            true,
        )

        expect(verdict.passed).toBe(false)
        expect(verdict.lines).toEqual([
            'FAIL sqlite/large\n     launch took 12000 ms',
        ])
    })

    it('fails on an error record', () => {
        const verdict = summarizeRecords(
            [{ event: 'error', phase: 'sqlite', message: 'boom' }],
            true,
        )

        expect(verdict).toEqual({
            passed: false,
            lines: ['ERROR sqlite: boom'],
        })
    })

    it('fails a run that stopped without reporting done', () => {
        const verdict = summarizeRecords(
            [caseRecord('sqlite/empty', true)],
            true,
        )

        expect(verdict.passed).toBe(false)
        expect(verdict.lines).toContain('FAIL the run never reported done')
    })

    it('names the phase a launch ended in when its process died', () => {
        const verdict = summarizeRecords(
            [
                caseRecord('sqlite/empty', true),
                {
                    event: 'phase-done',
                    phase: 'sqlite',
                    next: 'truncate-keystore',
                },
            ],
            false,
        )

        expect(verdict.passed).toBe(false)
        expect(verdict.lines).toContain(
            'FAIL phase truncate-keystore ended before its last record',
        )
    })

    it('names the first phase when a launch printed nothing', () => {
        expect(summarizeRecords([], false).lines).toEqual([
            'FAIL phase sqlite ended before its last record',
        ])
    })
})
