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

import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type {
    BootOutput,
    SignCheck,
    SignTarget,
} from '../../../apps/mobile/src/__upgrade__/bootContract'
import { readSnapshotRecords } from '../../release-fixtures/keystoreRecords'
import { readSnapshot } from '../../release-fixtures/snapshot'
import type { CapturedSnapshot } from '../../release-fixtures/snapshot'
import {
    ALL_INVARIANTS,
    INVARIANT_TEXT,
    checkBoot,
    formatViolation,
} from '../invariants'
import type { BootResult } from '../invariants'
import { summarizeSnapshot } from '../summary'

const SET = resolve(
    import.meta.dirname,
    '../../../release-fixtures/v8.0.0/ios/mix',
)

const seed = readSnapshot(SET)
const before = summarizeSnapshot(seed)

const clone = (snapshot: CapturedSnapshot): CapturedSnapshot =>
    JSON.parse(JSON.stringify(snapshot)) as CapturedSnapshot

const confirmed = (): SignCheck[] => {
    const targets: SignTarget[] = [
        ...before.accounts
            .filter(account => account.canSign)
            .map(account => ({
                subject: 'account' as const,
                address: account.address,
                kind: account.kind,
            })),
        ...before.passkeyIds.map(credentialId => ({
            subject: 'passkey' as const,
            credentialId,
        })),
    ]
    return targets.map(target => ({
        target,
        outcome: 'confirmed' as const,
        reason: null,
    }))
}

const boot = (
    change: (state: CapturedSnapshot, output: BootOutput) => void = () => {},
): BootResult => {
    const state = clone(seed)
    const output: BootOutput = {
        initError: null,
        events: [],
        signed: confirmed(),
        probe: { points: [], firedAtEvent: null, events: [] },
    }
    change(state, output)
    return {
        request: {} as BootResult['request'],
        state,
        output,
    }
}

const check = (result: BootResult) =>
    checkBoot({ before, seed, boot: result, invariants: ALL_INVARIANTS })

describe('checkBoot', () => {
    it('finds nothing in a clean boot', () => {
        expect(check(boot())).toEqual([])
    })

    it('flags an account that is no longer stored', () => {
        const result = boot(state => {
            const raw = JSON.parse(
                state.mmkv['mmkv.default']['accounts-store'] as string,
            )
            raw.state.accounts = raw.state.accounts.filter(
                (account: { custody: { kind: string } }) =>
                    account.custody.kind !== 'watch',
            )
            state.mmkv['mmkv.default']['accounts-store'] = JSON.stringify(raw)
        })

        expect(check(result)).toEqual([
            expect.objectContaining({
                invariant: 'same-accounts',
                kind: 'watch',
            }),
        ])
    })

    it('flags an account that no longer signs, with the init error as detail', () => {
        const result = boot((_state, output) => {
            output.initError = 'bootstrap threw'
            output.signed = []
        })

        const violations = check(result)

        expect(violations.length).toBeGreaterThan(0)
        expect(new Set(violations.map(v => v.invariant))).toEqual(
            new Set(['boots', 'still-signs']),
        )
        expect(
            violations.every(v => v.detail.includes('bootstrap threw')),
        ).toBe(true)
        expect(violations.map(v => v.kind)).toContain('passkey')
    })

    it('flags a failed signature with its reason', () => {
        const result = boot((_state, output) => {
            output.signed[0] = {
                ...output.signed[0],
                outcome: 'failed',
                reason: 'rejected by node',
            }
        })

        expect(check(result)).toEqual([
            expect.objectContaining({
                invariant: 'still-signs',
                detail: expect.stringContaining('rejected by node'),
            }),
        ])
    })

    it('flags a deleted secret with no proof, and accepts one covered by a proved delete', () => {
        const split = readSnapshotRecords(seed).find(
            record => record.layout === 'split' && record.secret !== undefined,
        )!
        const drop = (state: CapturedSnapshot) => {
            delete state.mmkv.keystore[`m/${split.id}`]
        }

        expect(check(boot(drop))).toEqual([
            expect.objectContaining({
                invariant: 'proved-deletes',
                kind: 'unattributed',
            }),
        ])
        expect(
            check(
                boot((state, output) => {
                    drop(state)
                    output.events.push({
                        mechanism: 'keystore',
                        migrationId: 'keystore-repairs/6',
                        operation: 'delete',
                        outcome: 'applied',
                        proved: 1,
                    } as BootOutput['events'][number])
                }),
            ),
        ).toEqual([])
    })

    it('flags a marker that advanced with no run event', () => {
        const advance = (state: CapturedSnapshot) => {
            const raw = JSON.parse(
                state.mmkv['mmkv.default']['accounts-store'] as string,
            )
            raw.version += 1
            state.mmkv['mmkv.default']['accounts-store'] = JSON.stringify(raw)
        }

        expect(check(boot(advance))).toEqual([
            expect.objectContaining({
                invariant: 'outcome-reported',
                detail: expect.stringContaining('accounts-store/v8'),
            }),
        ])
        expect(
            check(
                boot((state, output) => {
                    advance(state)
                    output.events.push({
                        mechanism: 'persisted-store',
                        migrationId: 'accounts-store/v8',
                        operation: 'run',
                        outcome: 'applied',
                    } as BootOutput['events'][number])
                }),
            ),
        ).toEqual([])
    })
})

describe('formatViolation', () => {
    it('names the set, the invariant, the kind and the detail', () => {
        expect(
            formatViolation('v8.0.0/ios/mix', {
                invariant: 'still-signs',
                kind: 'hd',
                detail: 'ADDR: nope',
            }),
        ).toBe(
            `v8.0.0/ios/mix: ${INVARIANT_TEXT['still-signs']}: hd: ADDR: nope`,
        )
    })
})
