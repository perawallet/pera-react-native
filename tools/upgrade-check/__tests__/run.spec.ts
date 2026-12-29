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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
    formatRecord,
    type UpgradeCheckRecord,
} from '../../../apps/benchmarks/src/upgrade-check/protocol.js'
import {
    UpgradeCheckArgsError,
    expectedCaseIds,
    parseUpgradeCheckArgs,
    summarizeRecords,
    waitForLaunch,
} from '../run.js'

describe('parseUpgradeCheckArgs', () => {
    it('takes the platform and defaults the rest', () => {
        const options = parseUpgradeCheckArgs(['ios'])

        expect(options).toMatchObject({
            platform: 'ios',
            skipBuild: false,
            launchTimeoutMs: 900_000,
        })
        expect(options.device).toBeUndefined()
        expect(options.outDir).toBeUndefined()
    })

    it('reads every flag', () => {
        expect(
            parseUpgradeCheckArgs([
                'android',
                '--device',
                'emulator-5554',
                '--skip-build',
                '--out',
                '/results',
                '--timeout',
                '60',
            ]),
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
        expect(() => parseUpgradeCheckArgs(argv)).toThrow(UpgradeCheckArgsError)
        expect(() => parseUpgradeCheckArgs(argv)).toThrow(message)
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

describe('summarizeRecords with expected cases', () => {
    const done: UpgradeCheckRecord = {
        event: 'done',
        phase: 'truncate-default',
    }

    it('fails a run that reported done without one of its cases', () => {
        const verdict = summarizeRecords(
            [caseRecord('sqlite/large', true), done],
            true,
            ['sqlite/empty', 'sqlite/large'],
        )

        expect(verdict.passed).toBe(false)
        expect(verdict.lines).toEqual([
            'PASS sqlite/large',
            'FAIL sqlite/empty was never reported',
        ])
    })

    it('passes when every expected case is there', () => {
        const verdict = summarizeRecords(
            [caseRecord('sqlite/empty', true), done],
            true,
            ['sqlite/empty'],
        )

        expect(verdict.passed).toBe(true)
    })

    it('leaves an errored run to its error record', () => {
        const verdict = summarizeRecords(
            [{ event: 'error', phase: 'sqlite', message: 'boom' }],
            true,
            ['sqlite/empty'],
        )

        expect(verdict.lines).toEqual(['ERROR sqlite: boom'])
    })
})

describe('expectedCaseIds', () => {
    it('lists every release fixture of the platform and each phase', () => {
        const ids = expectedCaseIds('android')

        expect(ids).toEqual([
            'sqlite/empty',
            'sqlite/fixture/v7.2.3',
            'sqlite/fixture/v8.0.0',
            'sqlite/large',
            'kv/keystore',
            'kv/mmkv.default',
            'network/sqlite',
            'network/truncate-keystore',
            'network/truncate-default',
        ])
    })

    // The device check installs a release over its own tag only.
    it('leaves out the stepped and Pera 6 directories beside the tags', () => {
        const root = mkdtempSync(join(tmpdir(), 'upgrade-cases-'))
        for (const dir of [
            'v8.0.0/android/mix',
            'stepped/v7.2.3-to-v8.0.0/android/mix',
            'pera6/android/sample',
        ]) {
            mkdirSync(join(root, dir), { recursive: true })
            writeFileSync(join(root, dir, 'database.sql'), '')
        }

        const ids = expectedCaseIds('android', root)
        rmSync(root, { recursive: true })

        expect(ids.filter(id => id.startsWith('sqlite/fixture/'))).toEqual([
            'sqlite/fixture/v8.0.0',
        ])
    })
})

describe('waitForLaunch', () => {
    it('keeps records an earlier read saw when the log has since rotated them out', async () => {
        vi.useFakeTimers()
        try {
            const first = formatRecord(caseRecord('sqlite/empty', false))
            const last = formatRecord({
                event: 'done',
                phase: 'truncate-default',
            })
            const reads = [[first], [last]]
            const waiting = waitForLaunch(
                () => reads.shift() ?? [],
                () => true,
                60_000,
            )
            await vi.advanceTimersByTimeAsync(5_000)
            const launch = await waiting

            expect(launch.isTerminal).toBe(true)
            expect(launch.records.map(record => record.event)).toEqual([
                'case',
                'done',
            ])
        } finally {
            vi.useRealTimers()
        }
    })
})
