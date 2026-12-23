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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    setLateResultsAllowed,
    useLateResultsStore,
} from '@perawallet/wallet-core-device'
import { SWAP_STATUS_REVERSIBLE_MS } from '@perawallet/wallet-core-swaps'
import type { RampQuote } from '../../models'

const { track } = vi.hoisted(() => ({ track: vi.fn() }))

vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<object>()),
    track,
}))

import { fundFunnel } from '../fundFunnel'

const quote: RampQuote = {
    kind: 'meld',
    quoteId: 'quote-1',
    provider: 'STRIPE',
    paymentMethod: { id: 'CARD', logo: null, name: 'Card' },
    sourceAmount: new Decimal(100),
    destinationAmount: new Decimal(500),
    sourceValueInUsd: new Decimal(108),
    destinationValueInUsd: null,
    expiresAt: null,
}

const offer = {
    entry_point: 'home',
    chain_id: 'algorand',
    provider: 'STRIPE',
    value_bucket: '100_1k',
}

const names = () => track.mock.calls.map(([event]) => event)
const named = (name: string) =>
    track.mock.calls.filter(([event]) => event === name)

describe('fundFunnel', () => {
    beforeEach(() => {
        fundFunnel.leave()
        useLateResultsStore.getState().resetState()
        setLateResultsAllowed(true)
        track.mockClear()
    })

    it('ignores every step while no visit is open', () => {
        fundFunnel.quoted('algorand', Date.now())
        fundFunnel.quoteBlocked('algorand', 'no_quotes')
        fundFunnel.submitted('algorand', quote).handedOff('order-1')
        fundFunnel.leave()

        expect(track).not.toHaveBeenCalled()
        expect(useLateResultsStore.getState().results).toEqual({})
    })

    it('reports each step in order, and no abandon after the handoff', () => {
        fundFunnel.open('home', 'algorand')
        fundFunnel.quoted('algorand', Date.now())
        fundFunnel.quoted('algorand', Date.now())
        fundFunnel.submitted('algorand', quote).handedOff('order-1')
        fundFunnel.leave()

        expect(names()).toEqual([
            'fund_open',
            'fund_quote',
            'fund_submit',
            'fund_handoff',
        ])
        expect(named('fund_handoff')[0][1]).toEqual(offer)
    })

    it('reports the furthest step when the user leaves', () => {
        fundFunnel.open('tab', 'algorand')
        fundFunnel.quoted('algorand', Date.now())
        fundFunnel.leave()
        fundFunnel.leave()

        expect(named('fund_abandon')).toEqual([
            [
                'fund_abandon',
                {
                    entry_point: 'tab',
                    chain_id: 'algorand',
                    last_step: 'quote',
                },
            ],
        ])
    })

    it('reports one quote problem once per visit, and each blocked order', () => {
        fundFunnel.open('home', 'algorand')
        fundFunnel.quoteBlocked('algorand', 'amount_too_low')
        fundFunnel.quoteBlocked('algorand', 'amount_too_low')
        expect(named('fund_blocked')).toHaveLength(1)

        fundFunnel.submitted('algorand', quote).blocked('cancelled')
        fundFunnel.submitted('algorand', quote).blocked('cancelled')
        expect(named('fund_blocked')).toHaveLength(3)
    })

    it('counts a quote kept from an earlier visit once it is used', () => {
        fundFunnel.open('home', 'algorand')
        fundFunnel.submitted('algorand', quote)

        expect(names()).toEqual(['fund_open', 'fund_quote', 'fund_submit'])
        expect(named('fund_quote')[0][1].duration_s).toBeUndefined()
    })

    it('ends an order once', () => {
        fundFunnel.open('home', 'algorand')
        const run = fundFunnel.submitted('algorand', quote)
        run.handedOff('order-1')
        run.failed()
        run.blocked('unknown')

        expect(names().slice(3)).toEqual(['fund_handoff'])
    })

    it('waits for an order being placed before it reports a leave', () => {
        fundFunnel.open('home', 'algorand')
        const run = fundFunnel.submitted('algorand', quote)
        fundFunnel.leave()
        expect(named('fund_abandon')).toHaveLength(0)

        run.blocked('cancelled')
        expect(named('fund_abandon')[0][1]).toMatchObject({
            last_step: 'submit',
        })
    })

    it('reports an order that could not be created', () => {
        fundFunnel.open('home', 'algorand')
        fundFunnel.submitted('algorand', quote).failed()

        expect(named('fund_fail')[0][1]).toEqual({
            ...offer,
            is_delayed: false,
            reason: 'order_failed',
        })
    })

    describe('an order that ends later', () => {
        beforeEach(() => {
            fundFunnel.open('home', 'algorand')
            fundFunnel.submitted('algorand', quote).handedOff('order-1')
            fundFunnel.leave()
            track.mockClear()
        })

        it('is reported complete once, without its id', () => {
            fundFunnel.orderStatusRead('order-1', 'in_progress')
            fundFunnel.orderStatusRead('order-2', 'completed')
            expect(track).not.toHaveBeenCalled()

            fundFunnel.orderStatusRead('order-1', 'completed')
            fundFunnel.orderStatusRead('order-1', 'completed')

            expect(track.mock.calls).toEqual([
                ['fund_complete', { ...offer, is_delayed: true }],
            ])
            expect(JSON.stringify(track.mock.calls)).not.toContain('order-1')
        })

        it.each(['expired', 'cancelled'] as const)(
            'is not reported as %s while the provider may overturn it',
            status => {
                vi.useFakeTimers({ now: Date.now() + 60_000 })
                fundFunnel.orderStatusRead('order-1', status)
                expect(track).not.toHaveBeenCalled()

                vi.advanceTimersByTime(SWAP_STATUS_REVERSIBLE_MS)
                fundFunnel.orderStatusRead('order-1', status)
                expect(named('fund_fail')[0][1]).toMatchObject({
                    reason: status,
                })
                vi.useRealTimers()
            },
        )

        it.each(['failed', 'refunded'] as const)(
            'is reported as %s',
            status => {
                fundFunnel.orderStatusRead('order-1', status)

                expect(track.mock.calls).toEqual([
                    [
                        'fund_fail',
                        { ...offer, is_delayed: true, reason: status },
                    ],
                ])
            },
        )
    })
})
