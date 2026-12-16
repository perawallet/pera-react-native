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
import type { FaultReport } from '../report'
import {
    countPointsByKind,
    faultReportJson,
    formatFaultReport,
    formatFaultViolation,
} from '../report'
import type { PlannedRun } from '../plan'

const run = (overrides: Partial<PlannedRun> = {}): PlannedRun => ({
    kind: 'keychain-read',
    site: 'keychain/app-secret:read',
    scope: 'migration',
    frame: 'a.ts:10 (f)',
    setId: 'v8.0.0/ios/mix',
    reason: 'locked',
    fault: {
        kind: 'keychain-read',
        site: 'keychain/app-secret:read',
        reason: 'locked',
    },
    stop: null,
    ...overrides,
})

const report = (): FaultReport => ({
    runs: [
        {
            run: run(),
            status: 'violated',
            violations: [
                {
                    invariant: 'no-permanent-decision',
                    kind: 'hd',
                    detail: 'declined/x holds y',
                },
            ],
            elapsedMs: 2500,
        },
        {
            run: run({
                kind: 'write',
                site: 'mmkv/keystore/m/<id>:set',
                reason: null,
                fault: null,
            }),
            status: 'held',
            violations: [],
            elapsedMs: 1000,
        },
    ],
    pointsByKind: { read: 3, 'keychain-read': 1, write: 2, await: 4 },
    boots: 5,
    elapsedMs: 12_340,
})

describe('formatFaultViolation', () => {
    it('names the set, point, reason, invariant, kind and detail', () => {
        expect(
            formatFaultViolation(run(), {
                invariant: 'no-permanent-decision',
                kind: 'hd',
                detail: 'declined/x holds y',
            }),
        ).toBe(
            'v8.0.0/ios/mix keychain-read keychain/app-secret:read locked: a transient failure is retried, never recorded as a decision: hd: declined/x holds y',
        )
    })

    it('uses the upgrade invariant text for a boot invariant', () => {
        expect(
            formatFaultViolation(run({ reason: null }), {
                invariant: 'still-signs',
                kind: 'passkey',
                detail: 'd',
            }),
        ).toContain(
            ': every account that could sign before signs after: passkey: d',
        )
    })
})

describe('formatFaultReport', () => {
    it('prints a line per run, violations under it, then the totals', () => {
        const lines = formatFaultReport(report()).split('\n')

        expect(lines[0]).toBe(
            'violated    keychain-read keychain/app-secret:read locked v8.0.0/ios/mix a.ts:10 (f) (2.5s)',
        )
        expect(lines[1]).toMatch(
            /^ {4}v8\.0\.0\/ios\/mix keychain-read .*declined\/x holds y$/,
        )
        expect(lines[2]).toMatch(
            /^held +write mmkv\/keystore\/m\/<id>:set v8\.0\.0\/ios\/mix/,
        )
        expect(lines).toContain(
            'points: read 3, keychain-read 1, write 2, await 4',
        )
        expect(lines).toContain('runs: 2, violated 1, held 1')
        expect(lines).toContain('boots: 5')
        expect(lines).toContain('elapsed: 12.3s')
    })
})

describe('faultReportJson', () => {
    it('round-trips the report', () => {
        expect(JSON.parse(faultReportJson(report()))).toEqual(report())
    })
})

describe('countPointsByKind', () => {
    it('counts each kind and site once', () => {
        const point = (kind: InjectionPoint['kind'], site: string) => ({
            kind,
            site,
        })

        expect(
            countPointsByKind([
                point('read', 'a'),
                point('read', 'a'),
                point('read', 'b'),
                point('write', 'a'),
            ]),
        ).toEqual({ read: 2, 'keychain-read': 0, write: 1, await: 0 })
    })
})
