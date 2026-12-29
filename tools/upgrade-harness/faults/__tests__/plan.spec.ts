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
import type { InjectionPoint } from '../../../../apps/mobile/src/__upgrade__/faults/contract'
import type { UpgradeFixtureSet } from '../../sets'
import { planFaultRuns } from '../plan'
import type { SetTrace } from '../plan'

const set = (
    id: string,
    kinds: UpgradeFixtureSet['kinds'],
): UpgradeFixtureSet => ({
    id,
    platform: 'ios',
    dir: `/sets/${id}`,
    kinds,
})

const point = (
    kind: InjectionPoint['kind'],
    site: string,
    stop: InjectionPoint['stop'] = null,
): InjectionPoint => ({
    kind,
    site,
    scope: 'migration',
    frame: `${site}.ts:1 (f)`,
    occurrences: 1,
    eventsBefore: 0,
    stop,
})

const OPTIONS = {
    readReasons: ['locked', 'corrupt', 'unavailable'] as const,
    pointFilter: null,
}

describe('planFaultRuns', () => {
    it('runs a site reached in three sets once, in the set with the most kinds', () => {
        const traces: SetTrace[] = [
            { set: set('v8/ios/hd', ['hd']), points: [point('write', 'w1')] },
            {
                set: set('v8/ios/mix', ['hd', 'algo25', 'watch']),
                points: [point('write', 'w1')],
            },
            {
                set: set('v7/ios/joint', ['joint']),
                points: [point('write', 'w1')],
            },
        ]

        const runs = planFaultRuns(traces, OPTIONS)

        expect(runs).toHaveLength(1)
        expect(runs[0]).toMatchObject({
            kind: 'write',
            site: 'w1',
            setId: 'v8/ios/mix',
            fault: { kind: 'write', site: 'w1' },
        })
    })

    it('breaks a tie on the lowest set id', () => {
        const traces: SetTrace[] = [
            { set: set('v8/ios/b', ['hd']), points: [point('write', 'w1')] },
            { set: set('v8/ios/a', ['watch']), points: [point('write', 'w1')] },
        ]

        expect(planFaultRuns(traces, OPTIONS)[0].setId).toBe('v8/ios/a')
    })

    it('expands a read into one run per reason, sorted', () => {
        const traces: SetTrace[] = [
            {
                set: set('s', ['hd']),
                points: [point('read', 'r1'), point('keychain-read', 'k1')],
            },
        ]

        const runs = planFaultRuns(traces, OPTIONS)

        expect(
            runs.map(run => `${run.kind} ${run.site} ${run.reason}`),
        ).toEqual([
            'keychain-read k1 corrupt',
            'keychain-read k1 locked',
            'keychain-read k1 unavailable',
            'read r1 corrupt',
            'read r1 locked',
            'read r1 unavailable',
        ])
        expect(runs[0].fault).toEqual({
            kind: 'keychain-read',
            site: 'k1',
            reason: 'corrupt',
        })
        expect(
            planFaultRuns(traces, { ...OPTIONS, readReasons: ['locked'] }),
        ).toHaveLength(2)
    })

    it('plans awaits that share a stop as one run with that stop', () => {
        const stop = { dir: '/stops/1' }
        const traces: SetTrace[] = [
            {
                set: set('s', ['hd']),
                points: [
                    point('await', 'm.ts:2:5', stop),
                    point('await', 'm.ts:1:5', stop),
                    point('await', 'm.ts:9:5', { dir: '/stops/2' }),
                    point('await', 'm.ts:0:5', null),
                ],
            },
        ]

        const runs = planFaultRuns(traces, OPTIONS)

        expect(runs.map(run => run.site)).toEqual(['m.ts:1:5', 'm.ts:9:5'])
        expect(runs[0]).toMatchObject({ fault: null, reason: null, stop })
    })

    it('plans a site only a new trace reaches', () => {
        const base: SetTrace = {
            set: set('a', ['hd']),
            points: [point('write', 'w1')],
        }
        const added: SetTrace = {
            set: set('b', ['hd']),
            points: [point('write', 'w2')],
        }

        expect(
            planFaultRuns([base, added], OPTIONS).map(run => run.site),
        ).toEqual(['w1', 'w2'])
    })

    it('keeps only the sites that contain the point filter', () => {
        const traces: SetTrace[] = [
            {
                set: set('a', ['hd']),
                points: [
                    point('write', 'mmkv/keystore/m'),
                    point('write', 'sqlite/x'),
                ],
            },
        ]

        expect(
            planFaultRuns(traces, { ...OPTIONS, pointFilter: 'sqlite' }).map(
                run => run.site,
            ),
        ).toEqual(['sqlite/x'])
    })

    it('leaves a site a direct upgrade reaches to it, whatever a stepped set holds', () => {
        const traces: SetTrace[] = [
            {
                set: {
                    ...set('a-stepped', ['hd', 'algo25', 'watch']),
                    from: 'v7.2.3',
                },
                points: [point('write', 'w1'), point('write', 'w2')],
            },
            { set: set('b-direct', ['hd']), points: [point('write', 'w1')] },
        ]

        const runs = planFaultRuns(traces, OPTIONS)

        expect(runs.map(run => `${run.site} ${run.setId}`)).toEqual([
            'w1 b-direct',
            'w2 a-stepped',
        ])
    })
})
