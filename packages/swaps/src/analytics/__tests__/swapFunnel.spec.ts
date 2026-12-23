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
import { makeSwapQuote } from '../../__tests__/swapQuoteFixture'

const { track } = vi.hoisted(() => ({ track: vi.fn() }))

vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<object>()),
    track,
}))

const { nativeAssetFor } = vi.hoisted(() => ({ nativeAssetFor: vi.fn() }))

vi.mock('@perawallet/wallet-core-assets', () => ({ nativeAssetFor }))

import {
    setLateResultsAllowed,
    useLateResultsStore,
} from '@perawallet/wallet-core-device'
import { swapFunnel } from '../swapFunnel'

const quote = makeSwapQuote({ provider: 'tinyman', amountInUsdValue: '250' })

const offer = {
    entry_point: 'home',
    chain_id: 'algorand',
    value_bucket: '100_1k',
    asset_in_kind: 'other',
    asset_out_kind: 'other',
    provider: 'tinyman',
}

const named = (name: string) =>
    track.mock.calls.filter(([event]) => event === name)

describe('swapFunnel', () => {
    beforeEach(() => {
        setLateResultsAllowed(true)
        swapFunnel.leave()
        track.mockClear()
        nativeAssetFor.mockReturnValue({ assetId: '0' })
    })

    it('ignores every step while no visit is open', () => {
        swapFunnel.amountEntered('algorand', 'typed')
        swapFunnel.quoted(quote, Date.now())
        swapFunnel.blocked('algorand', 'no_route')
        swapFunnel.reviewed(quote)
        swapFunnel.confirmed(quote).completed()
        swapFunnel.leave()

        expect(track).not.toHaveBeenCalled()
    })

    it('reports each step of a swap in order, with what opened it', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.amountEntered('algorand', 'typed')
        swapFunnel.quoted(quote, Date.now())
        swapFunnel.reviewed(quote)
        const run = swapFunnel.confirmed(quote)
        swapFunnel.signed()
        run.completed()
        swapFunnel.leave()

        expect(track.mock.calls.map(([event]) => event)).toEqual([
            'swap_open',
            'swap_amount_enter',
            'swap_quote',
            'swap_review',
            'swap_confirm',
            'swap_sign',
            'swap_complete',
        ])
        expect(named('swap_review')[0][1]).toEqual(offer)
        expect(named('swap_complete')[0][1]).toEqual({
            ...offer,
            duration_s: expect.any(Number),
            is_delayed: false,
        })
    })

    it('names the kind of asset, never the asset', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.reviewed(
            makeSwapQuote({
                assetIn: {
                    ref: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                        assetId: '0',
                    },
                },
                assetOut: {
                    crossChainAssetGroup: {
                        id: 'usdc',
                        name: 'USD Coin',
                        symbol: 'USDC',
                    },
                },
            }),
        )

        expect(named('swap_review')[0][1]).toMatchObject({
            asset_in_kind: 'native',
            asset_out_kind: 'stablecoin',
        })
    })

    it('reports the amount, a pair and a block reason once per visit', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.amountEntered('algorand', 'typed')
        swapFunnel.amountEntered('algorand', 'max')
        swapFunnel.quoted(quote, Date.now())
        swapFunnel.quoted(quote, Date.now())
        swapFunnel.blocked('algorand', 'no_route')
        swapFunnel.blocked('algorand', 'no_route')
        swapFunnel.blocked('algorand', 'amount_too_low')

        expect(named('swap_amount_enter')).toHaveLength(1)
        expect(named('swap_quote')).toHaveLength(1)
        expect(named('swap_blocked')).toHaveLength(2)
    })

    it('reports the steps again for a second swap in the same visit', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.amountEntered('algorand', 'typed')
        swapFunnel.confirmed(quote).completed()
        swapFunnel.amountEntered('algorand', 'typed')

        expect(named('swap_amount_enter')).toHaveLength(2)
    })

    it('reports a second leg of a swap as one signature', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.confirmed(quote)
        swapFunnel.signed()
        swapFunnel.signed()

        expect(named('swap_sign')).toHaveLength(1)
    })

    it.each([
        ['cancelled', 'cancelled'],
        ['rejected', 'rejected'],
        ['quote_expired', 'quote_expired'],
    ] as const)(
        'reports one abandon with reason %s when the user then leaves',
        (stopped, reason) => {
            swapFunnel.open('home', 'algorand')
            swapFunnel.reviewed(quote)
            swapFunnel.confirmed(quote).stopped(stopped)
            expect(named('swap_abandon')).toHaveLength(0)

            swapFunnel.leave()
            swapFunnel.leave()

            expect(named('swap_abandon')).toEqual([
                [
                    'swap_abandon',
                    {
                        entry_point: 'home',
                        chain_id: 'algorand',
                        last_step: 'confirm',
                        reason,
                    },
                ],
            ])
        },
    )

    it('reports a closed confirmation as cancelled, not after a new review', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.reviewed(quote)
        swapFunnel.reviewClosed()
        swapFunnel.leave()
        expect(named('swap_abandon')[0][1]).toMatchObject({
            last_step: 'review',
            reason: 'cancelled',
        })

        track.mockClear()
        swapFunnel.open('home', 'algorand')
        swapFunnel.reviewed(quote)
        swapFunnel.reviewClosed()
        swapFunnel.reviewed(quote)
        swapFunnel.leave()
        expect(named('swap_abandon')[0][1]).toMatchObject({ reason: 'left' })
    })

    it('does not report an abandon after a swap was sent', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.confirmed(quote).pending('cross_chain')
        swapFunnel.leave()

        expect(named('swap_pending')).toEqual([
            [
                'swap_pending',
                {
                    entry_point: 'home',
                    chain_id: 'algorand',
                    reason: 'cross_chain',
                },
            ],
        ])
        expect(named('swap_abandon')).toHaveLength(0)
    })

    it('lets a swap that is still running end by itself after the user left', () => {
        swapFunnel.open('home', 'algorand')
        const run = swapFunnel.confirmed(quote)
        swapFunnel.leave()
        expect(named('swap_abandon')).toHaveLength(0)

        run.completed()
        expect(named('swap_complete')).toHaveLength(1)

        swapFunnel.open('tab', 'algorand')
        const cancelled = swapFunnel.confirmed(quote)
        swapFunnel.leave()
        cancelled.stopped('cancelled')
        expect(named('swap_abandon')).toHaveLength(1)
    })

    it('leaves a newer swap of the visit running when an older one stops', () => {
        swapFunnel.open('home', 'algorand')
        const first = swapFunnel.confirmed(quote)
        const second = swapFunnel.confirmed(quote)
        first.stopped('cancelled')
        swapFunnel.leave()
        second.completed()

        expect(named('swap_abandon')).toHaveLength(0)
        expect(named('swap_complete')).toHaveLength(1)
    })

    it('never throws into a swap', () => {
        nativeAssetFor.mockImplementation(() => {
            throw new Error('no adapter')
        })
        swapFunnel.open('home', 'algorand')

        expect(() => swapFunnel.confirmed(quote).completed()).not.toThrow()
        expect(named('swap_complete')).toHaveLength(1)
    })

    it('reports a failure with where and why', () => {
        swapFunnel.open('home', 'algorand')
        swapFunnel.confirmed(quote).failed('submission', 'reverted')

        expect(named('swap_fail')[0][1]).toEqual({
            ...offer,
            duration_s: expect.any(Number),
            is_delayed: false,
            stage: 'submission',
            reason: 'reverted',
        })
    })

    describe('a result that comes later', () => {
        beforeEach(() => {
            useLateResultsStore.getState().resetState()
            setLateResultsAllowed(true)
        })

        const startCrossChain = () => {
            swapFunnel.open('home', 'algorand')
            const run = swapFunnel.confirmed(quote)
            swapFunnel.expectLater('order-1', quote)
            return run
        }

        it('is reported once, with what opened the swap', () => {
            startCrossChain().pending('cross_chain')
            swapFunnel.leave()

            swapFunnel.orderStatusRead('order-1', 'in_progress')
            expect(named('swap_complete')).toHaveLength(0)

            swapFunnel.orderStatusRead('order-1', 'completed')
            swapFunnel.orderStatusRead('order-1', 'completed')

            expect(named('swap_complete')).toHaveLength(1)
            expect(named('swap_complete')[0][1]).toEqual({
                ...offer,
                duration_s: expect.any(Number),
                is_delayed: true,
            })
        })

        it.each([
            ['failed', 'unknown'],
            ['refunded', 'refunded'],
        ] as const)('reports a %s order as %s', (status, reason) => {
            startCrossChain().pending('cross_chain')

            swapFunnel.orderStatusRead('order-1', status)

            expect(named('swap_fail')[0][1]).toMatchObject({
                stage: 'settlement',
                reason,
                is_delayed: true,
            })
        })

        it.each(['expired', 'cancelled'] as const)(
            'waits when the order reads %s, which may be overturned',
            status => {
                startCrossChain().pending('cross_chain')
                swapFunnel.orderStatusRead('order-1', status)
                expect(named('swap_fail')).toHaveLength(0)

                swapFunnel.orderStatusRead('order-1', 'completed')
                expect(named('swap_complete')).toHaveLength(1)
            },
        )

        it('is reported once when it arrives before the run ends', () => {
            const run = startCrossChain()
            swapFunnel.orderStatusRead('order-1', 'failed')
            run.failed('submission', 'reverted')
            run.pending('cross_chain')

            expect(named('swap_fail')).toHaveLength(1)
            expect(named('swap_pending')).toHaveLength(0)
        })

        it('is not credited to an earlier swap that is still running', () => {
            startCrossChain()
            swapFunnel.leave()
            swapFunnel.confirmed(quote)
            swapFunnel.expectLater('order-2', quote)

            expect(Object.keys(useLateResultsStore.getState().results)).toEqual(
                ['swap:order-1'],
            )
        })

        it('says nothing under a later consent, as after a wipe', () => {
            const run = startCrossChain()
            track.mockClear()
            setLateResultsAllowed(false)
            setLateResultsAllowed(true)

            swapFunnel.signed()
            swapFunnel.expectLater('order-2', quote)
            run.completed()

            expect(track).not.toHaveBeenCalled()
            expect(useLateResultsStore.getState().results).toEqual({})
        })

        it('never sends the order id', () => {
            startCrossChain().pending('cross_chain')
            swapFunnel.orderStatusRead('order-1', 'completed')

            expect(JSON.stringify(track.mock.calls)).not.toContain('order-1')
        })

        it.each([
            [
                'failed',
                (run: ReturnType<typeof startCrossChain>) =>
                    run.failed('submission', 'submission_failed'),
            ],
            [
                'stopped',
                (run: ReturnType<typeof startCrossChain>) =>
                    run.stopped('rejected'),
            ],
        ] as const)(
            'is not reported again when the run itself %s',
            (_, end) => {
                end(startCrossChain())
                track.mockClear()

                swapFunnel.orderStatusRead('order-1', 'completed')

                expect(track).not.toHaveBeenCalled()
                expect(useLateResultsStore.getState().results).toEqual({})
            },
        )

        it('keeps nothing for a swap no visit started', () => {
            swapFunnel.confirmed(quote)
            swapFunnel.expectLater('order-1', quote)

            expect(useLateResultsStore.getState().results).toEqual({})
        })

        it('keeps nothing without consent', () => {
            setLateResultsAllowed(false)
            startCrossChain().pending('cross_chain')
            setLateResultsAllowed(true)

            swapFunnel.orderStatusRead('order-1', 'completed')

            expect(named('swap_complete')).toHaveLength(0)
        })
    })
})
