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

import { beforeEach, describe, expect, it } from 'vitest'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import type { AccountChains } from '../../models'
import {
    isFoundAccountDeclined,
    useFoundAccountDeclinesStore,
    type DeclinedFoundKeys,
} from '../foundAccountDeclines'

const NOW = 1_800_000_000_000

const state = () => useFoundAccountDeclinesStore.getState()

const accountWithKeys = (...keyPairIds: string[]) =>
    buildTestAccount(
        TEST_CUSTODY.local,
        Object.fromEntries(
            keyPairIds.map((keyPairId, index) => [
                index === 0 ? FAKE_CHAIN_ID : `other-chain-${index}`,
                { address: `ADDR-${index}`, keyPairId },
            ]),
        ) as AccountChains,
    )

beforeEach(() => {
    state().resetState()
})

describe('declineKeys', () => {
    it('records each key with the given time', () => {
        state().declineKeys(['raw-1', 'raw-2'], NOW)

        expect(state().declinedKeys).toEqual({ 'raw-1': NOW, 'raw-2': NOW })
    })

    it('records a permanent decline as null', () => {
        state().declineKeys(['raw-1'], null)

        expect(state().declinedKeys).toEqual({ 'raw-1': null })
    })

    it('never shortens a permanent decline with a later snooze', () => {
        state().declineKeys(['raw-1'], null)
        state().declineKeys(['raw-1', 'raw-2'], NOW)

        expect(state().declinedKeys).toEqual({ 'raw-1': null, 'raw-2': NOW })
    })

    it('never shortens a longer snooze with a shorter one', () => {
        state().declineKeys(['raw-1'], NOW + 1000)
        state().declineKeys(['raw-1'], NOW)

        expect(state().declinedKeys).toEqual({ 'raw-1': NOW + 1000 })
    })
})

describe('isFoundAccountDeclined', () => {
    const account = accountWithKeys('raw-1')

    it('is declined for good when its key is declined with null', () => {
        expect(isFoundAccountDeclined(account, { 'raw-1': null }, NOW)).toBe(
            true,
        )
    })

    it('is declined while the snooze has not passed', () => {
        expect(isFoundAccountDeclined(account, { 'raw-1': NOW + 1 }, NOW)).toBe(
            true,
        )
    })

    it('is offered again once the snooze has passed', () => {
        expect(isFoundAccountDeclined(account, { 'raw-1': NOW }, NOW)).toBe(
            false,
        )
    })

    it('is offered when its key was never declined', () => {
        expect(isFoundAccountDeclined(account, {}, NOW)).toBe(false)
    })

    it('is offered when only some of its keys are declined', () => {
        const declined: DeclinedFoundKeys = { 'raw-1': null }

        expect(
            isFoundAccountDeclined(
                accountWithKeys('raw-1', 'raw-2'),
                declined,
                NOW,
            ),
        ).toBe(false)
    })

    it('is offered when it has no key to decline', () => {
        expect(
            isFoundAccountDeclined(
                buildTestAccount(TEST_CUSTODY.watch, {
                    [FAKE_CHAIN_ID]: { address: 'ADDR-watch' },
                }),
                { 'raw-1': null },
                NOW,
            ),
        ).toBe(false)
    })
})
