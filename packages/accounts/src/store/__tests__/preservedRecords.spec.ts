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
import type { PreservedAccountRecord, WalletAccount } from '../../models'
import { testAccount } from '../../__tests__/accountFactory'
import {
    accountIdsNeedingAttention,
    countAccountsMigration,
    isNamedByPreservedRecord,
} from '../preservedRecords'

const held = (id: string): WalletAccount =>
    testAccount('watch', `${id}-ADDR`, { id })

const downgraded = (accountId: string): PreservedAccountRecord => ({
    raw: '{}',
    storedVersion: 3,
    reason: 'downgraded',
    accountId,
})

describe('accountIdsNeedingAttention', () => {
    it('lists downgraded accounts in accounts order, skipping undecodable records and removed accounts', () => {
        const ids = accountIdsNeedingAttention({
            accounts: [held('a'), held('b'), held('c')],
            preservedRecords: [
                downgraded('c'),
                { raw: '{}', storedVersion: 3, reason: 'undecodable' },
                downgraded('removed'),
                downgraded('a'),
            ],
        })

        expect(ids).toEqual(['a', 'c'])
    })

    it('is empty when nothing was preserved', () => {
        expect(
            accountIdsNeedingAttention({
                accounts: [held('a')],
                preservedRecords: [],
            }),
        ).toEqual([])
    })
})

describe('countAccountsMigration', () => {
    const preservedRecords: PreservedAccountRecord[] = [
        downgraded('a'),
        { raw: '1', storedVersion: 3, reason: 'undecodable' },
        { raw: '2', storedVersion: 3, reason: 'undecodable' },
    ]

    it('counts the stored entries and the records this run preserved', () => {
        expect(
            countAccountsMigration(
                { accounts: [1, 2, 3, 4] },
                { preservedRecords },
                3,
            ),
        ).toEqual({ seen: 4, downgraded: 1, failed: 2 })
    })

    it('leaves out records kept by an earlier version', () => {
        expect(
            countAccountsMigration({ accounts: [1] }, { preservedRecords }, 6),
        ).toEqual({ seen: 1, downgraded: 0, failed: 0 })
    })

    it.each([
        ['no accounts', {}],
        ['a non-array accounts', { accounts: 'x' }],
        ['a null payload', null],
    ])('reports no entries for %s', (_name, persisted) => {
        expect(countAccountsMigration(persisted, {}, 3)).toEqual({
            seen: 0,
            downgraded: 0,
            failed: 0,
        })
    })
})

describe('isNamedByPreservedRecord', () => {
    const recordWith = (raw: string): PreservedAccountRecord => ({
        raw,
        storedVersion: 3,
        reason: 'undecodable',
    })

    it('matches a quoted id anywhere in the record text', () => {
        expect(
            isNamedByPreservedRecord('key-1', [
                recordWith('{"chains":{"algorand":{"keyPairId":"key-1"}}}'),
            ]),
        ).toBe(true)
    })

    it('does not match an id that is only a prefix of another', () => {
        expect(
            isNamedByPreservedRecord('key-1', [
                recordWith('{"keyPairId":"key-10"}'),
            ]),
        ).toBe(false)
    })

    it('matches nothing without records', () => {
        expect(isNamedByPreservedRecord('key-1', [])).toBe(false)
    })

    it('searches a record that is not valid JSON', () => {
        expect(
            isNamedByPreservedRecord('key-1', [recordWith('{"a":"key-1"')]),
        ).toBe(true)
    })
})
