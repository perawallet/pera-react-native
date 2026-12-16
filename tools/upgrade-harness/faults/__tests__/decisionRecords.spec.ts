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
import type { CapturedSnapshot } from '../../../release-fixtures/snapshot'
import { decisionRecordsOf } from '../decisionRecords'

const snapshot = (
    ledger: Record<string, string>,
    gate?: unknown,
): CapturedSnapshot => ({
    mmkv: {
        'pera-provider-migrations': ledger,
        'mmkv.default':
            gate === undefined
                ? {}
                : { 'migration-gate-store': JSON.stringify(gate) },
    },
    keychain: {},
    databaseSql: '',
})

const NOTE = 'com.perawallet.wallet/declined-records/'

describe('decisionRecordsOf', () => {
    it('lists the declined ids of each module', () => {
        expect(
            decisionRecordsOf(
                snapshot({
                    [`${NOTE}mod-a`]: JSON.stringify(['x', 'y']),
                    [`${NOTE}mod-b`]: JSON.stringify(['z']),
                    unrelated: 'noise',
                }),
            ),
        ).toEqual([
            { register: 'declined/mod-a', id: 'x' },
            { register: 'declined/mod-a', id: 'y' },
            { register: 'declined/mod-b', id: 'z' },
        ])
    })

    it('reads an unparsable note as one unreadable id', () => {
        expect(
            decisionRecordsOf(
                snapshot({ [`${NOTE}mod-a`]: '["cred-a","cred' }),
            ),
        ).toEqual([{ register: 'declined/mod-a', id: '<unreadable>' }])
    })

    it('lists a legacy wipe block only when one is set', () => {
        const set = snapshot(
            {},
            {
                state: { legacyWipeBlock: { versions: {}, addresses: ['A'] } },
                version: 1,
            },
        )
        const unset = snapshot(
            {},
            { state: { legacyWipeBlock: null }, version: 1 },
        )

        expect(decisionRecordsOf(set)).toEqual([
            { register: 'legacy-wipe-block', id: 'set' },
        ])
        expect(decisionRecordsOf(unset)).toEqual([])
        expect(decisionRecordsOf(snapshot({}))).toEqual([])
    })
})
