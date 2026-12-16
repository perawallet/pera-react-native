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
import { KNOWN_BUG_NAMES } from '../../../apps/mobile/src/__upgrade__/faults/knownBugs.js'
import { mapWithConcurrency } from '../boot.js'
import { parseReplayArgs, UsageError } from '../replay.js'

describe('parseReplayArgs', () => {
    it('defaults to a plain replay of every set', () => {
        expect(parseReplayArgs([])).toMatchObject({
            setFilter: null,
            faults: false,
            knownBug: null,
            pointFilter: null,
            reportPath: null,
            concurrency: 2,
        })
    })

    it('reads every flag', () => {
        const options = parseReplayArgs([
            '--set',
            'v8.0.0/ios',
            '--faults',
            '--concurrency',
            '4',
            '--read-reasons',
            'locked,corrupt',
            '--known-bug',
            KNOWN_BUG_NAMES[0],
            '--point',
            'migrator',
            '--report',
            'out.json',
        ])

        expect(options).toMatchObject({
            setFilter: 'v8.0.0/ios',
            faults: true,
            concurrency: 4,
            readReasons: ['locked', 'corrupt'],
            knownBug: KNOWN_BUG_NAMES[0],
            pointFilter: 'migrator',
            reportPath: expect.stringMatching(/out\.json$/),
        })
    })

    it('rejects an unknown known bug, read reason or a missing value', () => {
        expect(() => parseReplayArgs(['--known-bug', 'nope'])).toThrow(
            UsageError,
        )
        expect(() => parseReplayArgs(['--read-reasons', 'nope'])).toThrow(
            UsageError,
        )
        expect(() => parseReplayArgs(['--set'])).toThrow(UsageError)
        expect(() => parseReplayArgs(['--concurrency', '0'])).toThrow(
            UsageError,
        )
        expect(() => parseReplayArgs(['--bogus'])).toThrow(UsageError)
    })
})

describe('mapWithConcurrency', () => {
    it('keeps result order, passes each index and never exceeds the limit', async () => {
        let active = 0
        let peak = 0
        const results = await mapWithConcurrency(
            [10, 20, 30, 40, 50],
            2,
            async (item, index) => {
                active += 1
                peak = Math.max(peak, active)
                await new Promise(resolve => setTimeout(resolve, 5))
                active -= 1
                return `${index}:${item}`
            },
        )

        expect(results).toEqual(['0:10', '1:20', '2:30', '3:40', '4:50'])
        expect(peak).toBe(2)
    })
})
