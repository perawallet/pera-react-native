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

import { join, resolve, sep } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BootRequest } from '../../../apps/mobile/src/__upgrade__/bootContract.js'
import {
    BROKEN_MIGRATION_NAMES,
    KNOWN_BUG_NAMES,
} from '../../../apps/mobile/src/__upgrade__/faults/knownBugs.js'
import { readSnapshot } from '../../release-fixtures/snapshot.js'
import { mapWithConcurrency, runBoot } from '../boot.js'
import type { RunContext } from '../boot.js'
import type { BootResult } from '../invariants.js'
import {
    DEFAULT_SETS_ROOTS,
    parseReplayArgs,
    replaySet,
    UsageError,
} from '../replay.js'
import { listUpgradeFixtureSets } from '../sets.js'

vi.mock('../boot.js', async importOriginal => ({
    ...(await importOriginal<typeof import('../boot.js')>()),
    runBoot: vi.fn(),
}))

const SET = {
    id: 'v8.0.0/ios/mix',
    platform: 'ios' as const,
    dir: resolve(
        import.meta.dirname,
        '../../../release-fixtures/v8.0.0/ios/mix',
    ),
    kinds: [],
}
const CONTEXT: RunContext = { workDir: '/work', clockEpochMs: 0 }

/** A boot that left the fixture's state and signed everything asked of it. */
const cleanBoot = async (request: BootRequest): Promise<BootResult> => ({
    request,
    state: readSnapshot(request.setDir),
    output: {
        initError: null,
        events: [],
        signed: request.signers.map(target => ({
            target,
            outcome: 'confirmed',
            reason: null,
        })),
        probe: { points: [], firedAtEvent: null, events: [] },
    },
})

const requests = (): BootRequest[] =>
    vi.mocked(runBoot).mock.calls.map(([request]) => request)

describe('replaySet', () => {
    beforeEach(() => {
        vi.mocked(runBoot).mockReset().mockImplementation(cleanBoot)
    })

    it('boots a second time from the state the first boot left', async () => {
        const { report, trace } = await replaySet(
            SET,
            parseReplayArgs(['--faults']),
            CONTEXT,
        )

        const [first, second] = requests()
        expect(report.violations).toEqual([])
        expect(second).toMatchObject({
            seedDir: join(first.outDir, 'state'),
            signers: first.signers,
            probe: { dumpStops: false, fault: null },
        })
        expect(second.outDir).not.toBe(first.outDir)
        expect(trace).toMatchObject({ set: SET })
    })

    it('breaks the migration in both boots', async () => {
        await replaySet(
            SET,
            parseReplayArgs(['--break', BROKEN_MIGRATION_NAMES[0]]),
            CONTEXT,
        )

        expect(requests().map(request => request.patch)).toEqual([
            BROKEN_MIGRATION_NAMES[0],
            BROKEN_MIGRATION_NAMES[0],
        ])
    })

    it('keeps no trace of a Pera 6 set, which the fault runs leave out', async () => {
        const pera6 = DEFAULT_SETS_ROOTS.flatMap(listUpgradeFixtureSets).find(
            set => set.id === 'pera6/ios/sample',
        )!

        const { trace } = await replaySet(
            pera6,
            parseReplayArgs(['--faults']),
            CONTEXT,
        )

        expect(trace).toBeNull()
        expect(requests()[0].probe).toEqual({ dumpStops: false, fault: null })
    })

    it('reports only the first boot when it already broke an invariant', async () => {
        vi.mocked(runBoot).mockImplementation(async request => {
            const boot = await cleanBoot(request)
            return {
                ...boot,
                output: { ...boot.output, initError: 'crashed', signed: [] },
            }
        })

        const { report } = await replaySet(SET, parseReplayArgs([]), CONTEXT)

        expect(runBoot).toHaveBeenCalledTimes(1)
        expect(
            report.violations.map(violation => violation.invariant),
        ).toContain('boots')
    })
})

describe('parseReplayArgs', () => {
    it('defaults to a plain replay of every set', () => {
        expect(parseReplayArgs([])).toMatchObject({
            setFilter: null,
            faults: false,
            knownBug: null,
            breakName: null,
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

    it('replays the release sets and the Pera 6 sample, or only the directory named', () => {
        expect(parseReplayArgs([]).setsRoots).toEqual([...DEFAULT_SETS_ROOTS])
        expect(DEFAULT_SETS_ROOTS.map(root => root.split(sep).at(-1))).toEqual([
            'release-fixtures',
            'pera6-sample',
        ])
        expect(parseReplayArgs(['--sets', 'elsewhere']).setsRoots).toEqual([
            resolve('elsewhere'),
        ])
    })

    it('reads --break', () => {
        expect(
            parseReplayArgs(['--break', BROKEN_MIGRATION_NAMES[1]]),
        ).toMatchObject({
            breakName: BROKEN_MIGRATION_NAMES[1],
            faults: false,
        })
    })

    it('rejects an unknown broken migration, or one mixed with faults', () => {
        const broken = ['--break', BROKEN_MIGRATION_NAMES[0]]

        expect(() => parseReplayArgs(['--break', 'nope'])).toThrow(UsageError)
        expect(() => parseReplayArgs([...broken, '--faults'])).toThrow(
            UsageError,
        )
        expect(() =>
            parseReplayArgs([...broken, '--known-bug', KNOWN_BUG_NAMES[0]]),
        ).toThrow(UsageError)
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
