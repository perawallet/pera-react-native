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
    checkSecondBoot,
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
                kind: 'hd',
                detail: expect.stringContaining(split.id),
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

    it('names the kind of every account whose secret was deleted', () => {
        const algo25 = before.accounts.find(
            account => account.kind === 'algo25',
        )!
        const result = boot(state => {
            delete state.mmkv.keystore[`m/${algo25.keyPairId}`]
            delete state.mmkv.keystore['m/01a21d93-7220-75d6-8d3e-59910e48f2cf']
            delete state.keychain['app-secret']
        })

        const deletes = check(result).filter(
            violation => violation.invariant === 'proved-deletes',
        )

        // Without its master key every record is unreadable, so all of them are gone.
        expect(deletes.map(violation => violation.kind).sort()).toEqual([
            'algo25',
            'hd',
            'passkey',
            'unattributed',
        ])
    })

    it('names algo25 for a dropped algo25 record', () => {
        const algo25 = before.accounts.find(
            account => account.kind === 'algo25',
        )!

        const violations = check(
            boot(state => {
                delete state.mmkv.keystore[`m/${algo25.keyPairId}`]
            }),
        )

        expect(violations).toEqual([
            expect.objectContaining({
                invariant: 'proved-deletes',
                kind: 'algo25',
            }),
        ])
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

describe('checkSecondBoot', () => {
    const second = (change?: Parameters<typeof boot>[0]) =>
        checkSecondBoot({ first: boot(), second: boot(change) })

    it('finds nothing when the second boot changed nothing', () => {
        expect(second()).toEqual([])
    })

    it('ignores a location that changes on every boot', () => {
        expect(
            second(state => {
                state.mmkv.keystore['snapshot::launches'] = 2
            }),
        ).toEqual([])
    })

    it('names every other location it changed', () => {
        const violations = second(state => {
            state.mmkv['mmkv.default'].theme = 'dark'
        })

        expect(violations).toEqual([
            {
                invariant: 'second-boot-idempotent',
                kind: 'unattributed',
                detail: 'mmkv/mmkv.default/theme was added',
            },
        ])
        expect(formatViolation('v8.0.0/ios/mix', violations[0])).toBe(
            'v8.0.0/ios/mix: a second boot changes nothing: unattributed: mmkv/mmkv.default/theme was added',
        )
    })

    it('names the kind of the account whose key record it rewrote', () => {
        const algo25 = before.accounts.find(
            account => account.kind === 'algo25',
        )!

        const violations = second(state => {
            // Same content, different bytes.
            const location = `k/${algo25.keyPairId}`
            state.mmkv.keystore[location] =
                `${state.mmkv.keystore[location] as string} `
        })

        expect(violations).toContainEqual({
            invariant: 'second-boot-idempotent',
            kind: 'algo25',
            detail: `mmkv/keystore/k/${algo25.keyPairId} was changed`,
        })
    })

    const hdKey = `k/${before.accounts.find(account => account.kind === 'hd')!.keyPairId}`
    // A flat record has no `k/` or `m/` prefix; the iOS credential provider writes the passkey so.
    const bareRecord = Object.keys(seed.mmkv.keystore).find(
        name => !/^[km]\//.test(name),
    )!

    it.each([
        ['a derived key, which holds no material', hdKey, 'hd'],
        ['a passkey stored under its bare id', bareRecord, 'passkey'],
    ])('names the kind of a removed record: %s', (_, name, kind) => {
        const violations = second(state => {
            delete state.mmkv.keystore[name]
        })

        expect(violations).toContainEqual({
            invariant: 'second-boot-idempotent',
            kind,
            detail: `mmkv/keystore/${name} was removed`,
        })
    })

    it('names the kind of a record the second boot added under an account', () => {
        const violations = second(state => {
            state.mmkv.keystore[`${hdKey}-copy`] = state.mmkv.keystore[hdKey]
        })

        expect(violations).toContainEqual({
            invariant: 'second-boot-idempotent',
            kind: 'hd',
            detail: `mmkv/keystore/${hdKey}-copy was added`,
        })
    })

    it('still reports when the second boot left a keystore nothing opens', () => {
        const violations = second(state => {
            delete state.keychain['app-secret']
        })

        expect(violations).toContainEqual({
            invariant: 'second-boot-idempotent',
            kind: 'unattributed',
            detail: 'keychain/app-secret was removed',
        })
    })

    it('holds the second boot to what the first one left, not to the fixture', () => {
        const dropWatch = (state: CapturedSnapshot): void => {
            const raw = JSON.parse(
                state.mmkv['mmkv.default']['accounts-store'] as string,
            )
            raw.state.accounts = raw.state.accounts.filter(
                (account: { custody: { kind: string } }) =>
                    account.custody.kind !== 'watch',
            )
            state.mmkv['mmkv.default']['accounts-store'] = JSON.stringify(raw)
        }

        expect(
            checkSecondBoot({
                first: boot(dropWatch),
                second: boot(dropWatch),
            }),
        ).toEqual([])
    })

    it('compares a set with no keys, which has nothing to sign', () => {
        const watch = readSnapshot(resolve(SET, '../watch'))
        const output: BootOutput = {
            initError: null,
            events: [],
            signed: [],
            probe: { points: [], firedAtEvent: null, events: [] },
        }
        const booted = (state: CapturedSnapshot): BootResult => ({
            request: {} as BootResult['request'],
            state,
            output,
        })
        const changed = clone(watch)
        changed.mmkv['mmkv.default'].theme = 'dark'

        expect(
            checkSecondBoot({ first: booted(watch), second: booted(changed) }),
        ).toEqual([
            expect.objectContaining({ invariant: 'second-boot-idempotent' }),
        ])
    })
})
