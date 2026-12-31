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

import { describe, expect, test } from 'vitest'
import { createsAccount, groupByAccount } from '../accountGroups'
import {
    hdChainEntry,
    hdSeedEntry,
    hdWalletEntry,
    watchAccount,
} from './fakeImportDeps'

describe('groupByAccount', () => {
    test('runs groups in order of their earliest stage', () => {
        const groups = groupByAccount([
            watchAccount('WATCH'),
            hdChainEntry('0xeth', 2),
            hdWalletEntry(),
        ])

        expect(groups.map(([entry]) => entry.group)).toEqual([
            'FIRST/0/1',
            'FIRST/0/2',
            'WATCH',
        ])
    })

    test("keeps a group's entries in the order its record lists them", () => {
        const watched = { ...watchAccount('WATCH'), group: 'FIRST/0/1' }

        const groups = groupByAccount([
            watched,
            hdChainEntry(),
            hdWalletEntry(),
        ])

        expect(groups).toEqual([[watched, hdChainEntry(), hdWalletEntry()]])
    })
})

describe('createsAccount', () => {
    test('is false for a group that only restores a seed', () => {
        expect(createsAccount([hdSeedEntry()])).toBe(false)
        expect(createsAccount([hdSeedEntry(), hdWalletEntry()])).toBe(true)
    })
})
