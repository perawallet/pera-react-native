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
import type { ProbeRequest } from '../contract'
import { createProbe, type ProbeDeps } from '../probe'

const migrationStack = [
    'Error',
    '    at read (/repo/pkg/src/m.ts:5:1)',
    '    at main (/repo/app/src/a.ts:9:1)',
].join('\n')
const bootStack = 'Error\n    at boot (/repo/app/src/a.ts:9:1)'

const build = (
    request: Partial<ProbeRequest> = {},
    deps: Partial<ProbeDeps> = {},
) => {
    let serial = 0
    const stops: number[] = []
    const probe = createProbe(
        { dumpStops: false, fault: null, ...request },
        {
            repoRoot: '/repo',
            scope: { files: ['pkg/src/**'], excludeFiles: [] },
            stack: () => migrationStack,
            writeSerial: () => serial,
            captureStop: index => {
                stops.push(index)
                return { dir: `/stops/${index}` }
            },
            ...deps,
        },
    )
    return { probe, bump: () => void serial++, stops }
}

const readSite = 'pkg/src/m.ts:5 < app/src/a.ts:9'
const read = { status: 'read', value: 1 } as const

describe('probe', () => {
    it('records points with scope, frame, occurrences and events before', () => {
        const { probe } = build()
        probe.atRead(read)
        probe.recordEvent({} as never)
        probe.atRead(read)

        const [point] = probe.output().points

        expect(point).toMatchObject({
            kind: 'read',
            site: readSite,
            scope: 'migration',
            frame: 'pkg/src/m.ts:5 (read)',
            occurrences: 2,
            eventsBefore: 0,
        })
    })

    it('scopes a point as boot when no frame is migration code', () => {
        const { probe } = build({}, { stack: () => bootStack })
        probe.atRead(read)

        expect(probe.output().points[0]?.scope).toBe('boot')
    })

    it('fails a read at its first occurrence only and notes the event count', () => {
        const { probe } = build({
            fault: { kind: 'read', site: readSite, reason: 'locked' },
        })
        probe.recordEvent({} as never)

        expect(probe.atRead(read)).toEqual({
            status: 'failed',
            reason: 'locked',
        })
        expect(probe.atRead(read)).toBe(read)
        expect(probe.output().firedAtEvent).toBe(1)
    })

    it('throws a write fault once', () => {
        const location = {
            store: 'sqlite',
            file: 'db',
            statement: 'INSERT a',
        } as const
        const { probe } = build({
            fault: { kind: 'write', site: 'sqlite/db/INSERT a' },
        })

        expect(() => probe.beforeWrite(location)).toThrow('disk is full')
        expect(() => probe.beforeWrite(location)).not.toThrow()
        expect(probe.output().firedAtEvent).toBe(0)
    })

    it('throws a keychain fault for that service from then on, with the mapped code', () => {
        const { probe } = build({
            fault: {
                kind: 'keychain-read',
                site: 'keychain/svc:read',
                reason: 'unavailable',
            },
        })

        for (let attempt = 0; attempt < 2; attempt++) {
            expect(() => probe.beforeKeychainRead('svc')).toThrow(
                expect.objectContaining({ code: '-34018' }),
            )
        }
        expect(() => probe.beforeKeychainRead('other')).not.toThrow()
    })

    it('returns the awaited value and captures a stop only when the serial moved', () => {
        const { probe, bump, stops } = build({ dumpStops: true })

        expect(probe.atAwait('s:1:1', 'v')).toBe('v')
        bump()
        probe.atAwait('s:2:1', 'v')
        probe.atAwait('s:3:1', 'v')
        bump()
        probe.atAwait('s:4:1', 'v')

        const points = probe.output().points
        expect(stops).toEqual([0, 1])
        expect(points.map(point => point.stop?.dir ?? null)).toEqual([
            null,
            '/stops/0',
            '/stops/0',
            '/stops/1',
        ])
    })

    it('records nothing after close', () => {
        const { probe } = build({
            fault: { kind: 'write', site: 'keychain/s:set' },
        })
        probe.close()
        probe.atRead(read)
        probe.recordEvent({} as never)

        expect(() =>
            probe.beforeWrite({ store: 'keychain', service: 's', op: 'set' }),
        ).not.toThrow()
        expect(probe.output().points).toEqual([])
        expect(probe.output().events).toEqual([])
    })
})
