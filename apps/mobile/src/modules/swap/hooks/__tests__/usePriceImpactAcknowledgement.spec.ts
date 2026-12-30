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
import { renderHook, act } from '@test-utils/render'
import type { SwapQuote } from '@perawallet/wallet-core-swaps'
import { usePriceImpactAcknowledgement } from '../usePriceImpactAcknowledgement'

const mockLimits = vi.hoisted(() => ({ high: 5, usdLoss: 5 }))

vi.mock('@perawallet/wallet-core-remote-config', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-remote-config')
    >()),
    useRemoteConfig: () => ({
        getNumberValue: (key: string) =>
            key === 'swap_usd_loss_threshold'
                ? mockLimits.usdLoss
                : mockLimits.high,
    }),
}))

const quoteWith = (
    priceImpact: string | null,
    overrides: { provider?: string; amount?: string; slippage?: string } = {},
) =>
    ({
        provider: overrides.provider ?? 'tinyman',
        request: {
            sourceAsset: { chainId: 'algorand', assetId: '0' },
            destinationAsset: { chainId: 'algorand', assetId: '1' },
            sourceAmount: new Decimal(overrides.amount ?? '100'),
            slippage: overrides.slippage ?? null,
        },
        priceImpact: priceImpact === null ? null : new Decimal(priceImpact),
    }) as unknown as SwapQuote

/** No price impact, and `percent` of the paid USD value lost. */
const losing = (percent: number) =>
    ({
        ...quoteWith(null),
        amountInUsdValue: '100',
        amountOutUsdValue: String(100 - percent),
    }) as SwapQuote

const render = (quote: SwapQuote | null) =>
    renderHook(
        ({ current }: { current: SwapQuote | null }) =>
            usePriceImpactAcknowledgement(current),
        { initialProps: { current: quote } },
    )

describe('usePriceImpactAcknowledgement', () => {
    beforeEach(() => {
        mockLimits.high = 5
        mockLimits.usdLoss = 5
    })

    it('lets a normal impact through with nothing to tick', () => {
        const { result } = render(quoteWith('0.3'))

        expect(result.current.warning).toBeNull()
        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it('asks for nothing while there is no quote', () => {
        const { result } = render(null)

        expect(result.current.warning).toBeNull()
    })

    it.each(['12', null])(
        'holds confirm until an impact of %s is acknowledged, and again once unticked',
        impact => {
            const { result } = render(quoteWith(impact))
            expect(result.current.isConfirmAllowed).toBe(false)

            act(() => result.current.toggle())
            expect(result.current.isAcknowledged).toBe(true)
            expect(result.current.isConfirmAllowed).toBe(true)

            act(() => result.current.toggle())
            expect(result.current.isConfirmAllowed).toBe(false)
        },
    )

    it.each([
        ['the same', quoteWith('12')],
        ['a better', quoteWith('9')],
        ['a normal', quoteWith('1')],
    ])('does not ask again for %s impact on a refresh', (_, next) => {
        const { result, rerender } = render(quoteWith('12'))
        act(() => result.current.toggle())

        rerender({ current: next })

        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it.each([
        ['a worse impact', quoteWith('13')],
        ['an unknown impact', quoteWith(null)],
        ['another amount', quoteWith('12', { amount: '200' })],
        ['another slippage', quoteWith('12', { slippage: '1' })],
        ['another provider', quoteWith('12', { provider: 'vestige-v4' })],
    ])('asks again for %s', (_, next) => {
        const { result, rerender } = render(quoteWith('12'))
        act(() => result.current.toggle())

        rerender({ current: next })

        expect(result.current.isAcknowledged).toBe(false)
        expect(result.current.isConfirmAllowed).toBe(false)
    })

    it('records the figure on screen when a worse quote is ticked', () => {
        const { result, rerender } = render(quoteWith('12'))
        act(() => result.current.toggle())
        rerender({ current: quoteWith('20') })

        act(() => result.current.toggle())

        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it('asks for nothing on a small USD loss', () => {
        const { result } = render(losing(1))

        expect(result.current.warning).toBeNull()
        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it('holds confirm on a USD loss at the limit until acknowledged', () => {
        const { result } = render(losing(5))
        expect(result.current.warning?.kind).toBe('usd-loss')
        expect(result.current.isConfirmAllowed).toBe(false)

        act(() => result.current.toggle())

        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it.each([
        ['lowered', 3, 4, 'usd-loss'],
        ['raised', 8, 6, undefined],
    ])('follows a %s remote USD loss limit', (_, limit, loss, kind) => {
        mockLimits.usdLoss = limit

        const { result } = render(losing(loss))

        expect(result.current.warning?.kind).toBe(kind)
    })

    it('does not move the price impact warning with the USD loss limit', () => {
        mockLimits.usdLoss = 8

        const { result } = render(quoteWith('6'))

        expect(result.current.warning?.kind).toBe('very-high')
    })

    it('does not move the USD loss warning with the price impact limit', () => {
        mockLimits.high = 3

        const { result } = render(losing(4))

        expect(result.current.warning).toBeNull()
    })

    it.each([
        ['the same', losing(12)],
        ['a smaller', losing(9)],
    ])('does not ask again for %s USD loss on a refresh', (_, next) => {
        const { result, rerender } = render(losing(12))
        act(() => result.current.toggle())

        rerender({ current: next })

        expect(result.current.isConfirmAllowed).toBe(true)
    })

    it.each([
        ['a worse USD loss', losing(12), losing(13)],
        ['a USD loss after a ticked unknown', quoteWith(null), losing(12)],
    ])('asks again for %s', (_, ticked, next) => {
        const { result, rerender } = render(ticked)
        act(() => result.current.toggle())

        rerender({ current: next })

        expect(result.current.isConfirmAllowed).toBe(false)
    })
})
