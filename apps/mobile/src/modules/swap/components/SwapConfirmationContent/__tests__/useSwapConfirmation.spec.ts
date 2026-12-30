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

import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { formatNumber } from '@perawallet/wallet-core-shared'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import {
    useSwapAccount,
    useSwapSourceCostQuery,
    type SwapQuote,
    type SwapSourceCost,
} from '@perawallet/wallet-core-swaps'
import type { SwapExecutionStatus } from '../../../hooks/useSwapExecution'
import { useSwapConfirmation } from '../useSwapConfirmation'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const { STYLES, mockUseAssetsQuery, thresholds } = vi.hoisted(() => ({
    STYLES: {
        detailValue: { name: 'detailValue' },
        priceImpactLow: { name: 'priceImpactLow' },
        priceImpactMedium: { name: 'priceImpactMedium' },
        priceImpactHigh: { name: 'priceImpactHigh' },
    },
    mockUseAssetsQuery: vi.fn(),
    thresholds: { low: 1, high: 5 },
}))

vi.mock('@perawallet/wallet-core-remote-config', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-remote-config')
        >()
    return {
        ...actual,
        useRemoteConfig: () => ({
            getNumberValue: (key: string) =>
                key === actual.RemoteConfigKeys.swap_price_impact_low_threshold
                    ? thresholds.low
                    : thresholds.high,
        }),
    }
})

vi.mock('../styles', () => ({ useStyles: () => STYLES }))

const mockUseSwapNetworkFeeWarning = vi.hoisted(() => vi.fn())
vi.mock('../useSwapNetworkFeeWarning', () => ({
    useSwapNetworkFeeWarning: mockUseSwapNetworkFeeWarning,
}))

const mockHaptics = vi.hoisted(() => ({ warning: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useAssetsQuery: mockUseAssetsQuery,
    formatAssetAmount: (
        amount: { toString: () => string },
        options: { unitName?: string; decimals?: number },
    ) => `${amount.toString()} ${options.unitName ?? `d${options.decimals}`}`,
}))

const refOf = (assetId: string) => ({
    chainId: 'algorand' as const,
    networkId: 'mainnet' as const,
    assetId,
})
const ALGO = { assetId: '0', ref: refOf('0'), unitName: 'ALGO', decimals: 6 }
const USDC = {
    assetId: '31566704',
    ref: refOf('31566704'),
    unitName: 'USDC',
    decimals: 6,
}
const ASSETS: Record<string, { assetId: string; name: string }> = {
    '0': { assetId: '0', name: 'Algo' },
    '31566704': { assetId: '31566704', name: 'USD Coin' },
}

const SOURCE_COST: SwapSourceCost = {
    networkFee: new Decimal(10).pow(15),
    expectedNetworkFee: new Decimal(10).pow(14),
    shortfall: null,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
}

const mockSourceCost = (sourceCost: SwapSourceCost | null) =>
    vi.mocked(useSwapSourceCostQuery).mockReturnValue({
        sourceCost,
        isLoading: false,
    })

const makeQuote = (overrides: Partial<SwapQuote> = {}): SwapQuote =>
    ({
        assetIn: ALGO,
        assetOut: USDC,
        amountIn: new Decimal(0),
        request: { slippage: null },
        fees: [],
        ...overrides,
    }) as unknown as SwapQuote

const renderConfirmation = (
    quote: SwapQuote,
    swapStatus: SwapExecutionStatus = 'idle',
) => renderHook(() => useSwapConfirmation({ scope: SCOPE, quote, swapStatus }))

const mockCurrency = (usdToPreferred: (usd: Decimal) => Decimal | null) =>
    vi.mocked(useCurrency).mockReturnValue({
        preferredCurrency: 'EUR',
        usdToPreferred,
    } as unknown as ReturnType<typeof useCurrency>)

describe('useSwapConfirmation', () => {
    beforeEach(() => {
        mockHaptics.warning.mockClear()
        Object.assign(thresholds, { low: 1, high: 5 })
        mockUseSwapNetworkFeeWarning.mockReturnValue(null)
        mockUseAssetsQuery.mockReset()
        mockUseAssetsQuery.mockImplementation((_scope, ids: string[]) => ({
            data: new Map(ids.map(id => [id, ASSETS[id]])),
        }))
        mockCurrency(usd => usd.mul(2))
        mockSourceCost(null)
        vi.mocked(formatNumber).mockReturnValue({
            sign: '',
            integer: '0',
            fraction: '.25',
        } as unknown as ReturnType<typeof formatNumber>)
    })

    describe('source cost', () => {
        it('shows no fee and blocks nothing with no estimate', () => {
            const { result } = renderConfirmation(makeQuote())

            expect(result.current).toMatchObject({
                networkFeeDisplay: null,
                insufficientFeeMessage: null,
            })
        })

        it('shows the network fee in the native asset', () => {
            mockSourceCost(SOURCE_COST)

            const { result } = renderConfirmation(makeQuote())

            expect(result.current.networkFeeDisplay).toBe(
                `${SOURCE_COST.networkFee.toString()} ETH`,
            )
            expect(result.current.insufficientFeeMessage).toBeNull()
        })

        it('passes the estimate and its loading state to the high-fee warning', () => {
            vi.mocked(useSwapSourceCostQuery).mockReturnValue({
                sourceCost: SOURCE_COST,
                isLoading: true,
            })
            mockUseSwapNetworkFeeWarning.mockReturnValue('high fee')
            const quote = makeQuote()

            const { result } = renderConfirmation(quote)

            expect(mockUseSwapNetworkFeeWarning).toHaveBeenCalledWith({
                quote,
                scope: SCOPE,
                sourceCost: SOURCE_COST,
                isSourceCostLoading: true,
            })
            expect(result.current.highNetworkFeeMessage).toBe('high fee')
        })

        it('names the shortfall so confirmation can stay off', () => {
            mockSourceCost({ ...SOURCE_COST, shortfall: new Decimal(1) })

            const { result } = renderConfirmation(makeQuote())

            expect(result.current.insufficientFeeMessage).toBe(
                'swap.quote.insufficient_network_fee',
            )
        })
    })

    describe('receiveScope', () => {
        const ETH_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const
        const crossChainQuote = (destinationAddress: string) =>
            makeQuote({
                routeKind: 'cross-chain',
                request: {
                    slippage: null,
                    destinationAddress,
                    destinationAsset: { ...ETH_SCOPE, assetId: '0' },
                },
            } as unknown as Partial<SwapQuote>)

        it('names the destination network of a cross-chain swap', () => {
            const { result } = renderConfirmation(crossChainQuote('0xRECEIVER'))

            expect(result.current.receiveScope).toEqual(ETH_SCOPE)
        })

        it('notes where the payout lands', () => {
            const { result } = renderConfirmation(crossChainQuote('0xRECEIVER'))

            expect(result.current.crossChainNote).toEqual(expect.any(String))
        })

        it('has no note on a same-chain swap', () => {
            const { result } = renderConfirmation(makeQuote())

            expect(result.current.crossChainNote).toBeNull()
        })

        it('is null on a same-chain swap', () => {
            const { result } = renderConfirmation(makeQuote())

            expect(result.current.receiveScope).toBeNull()
        })
    })

    it('reads the receive asset on the chain it pays out on', () => {
        const ethRef = {
            chainId: 'ethereum',
            networkId: 'mainnet',
            assetId: '0',
        } as const

        renderConfirmation(
            makeQuote({
                assetOut: {
                    assetId: '0',
                    ref: ethRef,
                    unitName: 'ETH',
                    decimals: 18,
                } as unknown as SwapQuote['assetOut'],
            }),
        )

        expect(mockUseAssetsQuery).toHaveBeenCalledWith(
            { chainId: 'ethereum', networkId: 'mainnet' },
            ['0'],
            { fetchMissing: true },
        )
    })

    it('exposes the swap account', () => {
        const account = { id: 'acc-1' }
        vi.mocked(useSwapAccount).mockReturnValueOnce(
            account as unknown as ReturnType<typeof useSwapAccount>,
        )

        const { result } = renderConfirmation(makeQuote())

        expect(result.current.swapAccount).toBe(account)
    })

    it('resolves both swap assets from the quote', () => {
        const { result } = renderConfirmation(makeQuote())

        expect(result.current.inAsset).toBe(ASSETS['0'])
        expect(result.current.outAsset).toBe(ASSETS['31566704'])
        expect(mockUseAssetsQuery).toHaveBeenCalledWith(SCOPE, ['0'], {
            fetchMissing: true,
        })
        expect(mockUseAssetsQuery).toHaveBeenCalledWith(SCOPE, ['31566704'], {
            fetchMissing: true,
        })
    })

    it('leaves the assets unresolved while the asset query has no data', () => {
        mockUseAssetsQuery.mockReturnValue({ data: undefined })

        const { result } = renderConfirmation(makeQuote())

        expect(result.current.inAsset).toBeUndefined()
        expect(result.current.outAsset).toBeUndefined()
    })

    it.each<[SwapExecutionStatus, boolean]>([
        ['idle', false],
        ['preparing', true],
        ['signing', true],
        ['submitting', true],
        ['updating-status', true],
        ['success', false],
        ['pending-cosign', false],
        ['verifying', false],
        ['error', false],
    ])('derives processing state for %s', (status, isProcessing) => {
        const { result } = renderConfirmation(makeQuote(), status)

        expect(result.current.isProcessing).toBe(isProcessing)
    })

    it('formats the pay and receive amounts with each asset decimals', () => {
        const quote = makeQuote({
            amountIn: new Decimal('1000000'),
            amountOut: new Decimal('250000'),
            assetOut: { ...USDC, decimals: 2 } as SwapQuote['assetOut'],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.payDisplay).toBe('1000000 d6')
        expect(result.current.receiveDisplay).toBe('250000 d2')
    })

    it('converts the USD values into the preferred currency', () => {
        const quote = makeQuote({
            amountInUsdValue: '10',
            amountOutUsdValue: '9.5',
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.payFiatValue?.toString()).toBe('20')
        expect(result.current.receiveFiatValue?.toString()).toBe('19')
    })

    it('omits the fiat lines while the exchange rate is unresolved', () => {
        mockCurrency(() => null)
        const quote = makeQuote({
            amountInUsdValue: '10',
            amountOutUsdValue: '9.5',
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.payFiatValue).toBeNull()
        expect(result.current.receiveFiatValue).toBeNull()
    })

    it('formats the rate from the quote amounts', () => {
        const quote = makeQuote({
            amountIn: new Decimal('4000000'),
            amountOut: new Decimal('1000000'),
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.rateDisplay).toBe('1 ALGO ≈ 0.25 USDC')
        expect(vi.mocked(formatNumber).mock.calls[0][0]).toEqual(
            new Decimal('0.25'),
        )
    })

    it('shows no rate when an asset has unknown decimals', () => {
        const quote = makeQuote({
            amountIn: new Decimal('4000000'),
            amountOut: new Decimal('1000000'),
            assetOut: {
                ...USDC,
                decimals: undefined,
            } as unknown as SwapQuote['assetOut'],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.rateDisplay).toBeNull()
    })

    it('formats the minimum received in the out asset', () => {
        const quote = makeQuote({ minimumAmountOut: new Decimal('240000') })

        const { result } = renderConfirmation(quote)

        expect(result.current.minimumReceivedDisplay).toBe('240000 USDC')
    })

    it('leaves out every detail the route does not report', () => {
        const { result } = renderConfirmation(makeQuote())

        expect(result.current).toMatchObject({
            minimumReceivedDisplay: null,
            peraFeeDisplay: null,
            providerFeeDisplay: null,
            networkFeeDisplay: null,
            priceImpactDisplay: null,
        })
    })

    it('shows the provider fee a quote charges separately', () => {
        const quote = makeQuote({
            fees: [
                {
                    kind: 'provider',
                    asset: refOf('0'),
                    amount: new Decimal('2500'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.providerFeeDisplay).toBe('2500 ALGO')
    })

    it('falls back to the network fee on the quote without a source estimate', () => {
        const quote = makeQuote({
            fees: [
                {
                    kind: 'network',
                    asset: refOf('0'),
                    amount: new Decimal('1000'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.networkFeeDisplay).toBe('1000 ALGO')
    })

    it('leaves out a network fee charged on the receive chain', () => {
        const quote = makeQuote({
            fees: [
                {
                    kind: 'network',
                    asset: {
                        chainId: 'ethereum',
                        networkId: 'mainnet',
                        assetId: 'native',
                    },
                    amount: new Decimal('1000'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.networkFeeDisplay).toBeNull()
    })

    it("holds the quote's network fee while the source estimate loads", () => {
        vi.mocked(useSwapSourceCostQuery).mockReturnValue({
            sourceCost: null,
            isLoading: true,
        })
        const quote = makeQuote({
            fees: [
                {
                    kind: 'network',
                    asset: refOf('0'),
                    amount: new Decimal('1000'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.networkFeeDisplay).toBeNull()
    })

    it('labels a slippage the router chose as Auto', () => {
        const { result } = renderConfirmation(makeQuote())

        expect(result.current.slippageDisplay).toBe('swap.provider.auto_label')
    })

    it("prefers the source chain's estimate over the quote's network fee", () => {
        mockSourceCost(SOURCE_COST)
        const quote = makeQuote({
            fees: [
                {
                    kind: 'network',
                    asset: refOf('0'),
                    amount: new Decimal('1000'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.networkFeeDisplay).toBe(
            `${SOURCE_COST.networkFee.toString()} ETH`,
        )
    })

    it('formats the Pera fee in the asset it is charged in', () => {
        const quote = makeQuote({
            fees: [
                {
                    kind: 'pera',
                    asset: refOf('0'),
                    amount: new Decimal('1500'),
                    usdValue: null,
                },
            ],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.peraFeeDisplay).toBe('1500 ALGO')
    })

    it('shows the requested slippage as a percent', () => {
        const quote = makeQuote({
            request: { slippage: '1' } as SwapQuote['request'],
        })

        const { result } = renderConfirmation(quote)

        expect(result.current.slippageDisplay).toBe('1%')
    })

    it('plays the warning haptic once for a quote at the high price impact threshold', () => {
        const { rerender } = renderConfirmation(
            makeQuote({ priceImpact: new Decimal('5') }),
        )
        rerender()

        expect(mockHaptics.warning).toHaveBeenCalledTimes(1)
    })

    it('warns on a large USD loss without showing it as a price impact', () => {
        const quote = makeQuote({
            priceImpact: null,
            amountInUsdValue: '100',
            amountOutUsdValue: '80',
        })

        const { result, rerender } = renderConfirmation(quote)
        rerender()

        expect(result.current.priceImpactWarning?.kind).toBe('usd-loss')
        expect(result.current.priceImpactDisplay).toBeNull()
        expect(mockHaptics.warning).toHaveBeenCalledTimes(1)
    })

    it('plays no warning haptic when the loss is unknown', () => {
        renderConfirmation(makeQuote({ priceImpact: null }))

        expect(mockHaptics.warning).not.toHaveBeenCalled()
    })

    it('plays no warning haptic just under the threshold', () => {
        renderConfirmation(makeQuote({ priceImpact: new Decimal('4.99') }))

        expect(mockHaptics.warning).not.toHaveBeenCalled()
    })

    it.each([
        ['0.5', false, '0.5%', 'priceImpactLow'],
        ['1', false, '1%', 'priceImpactMedium'],
        ['4.999', false, '5%', 'priceImpactMedium'],
        ['5', true, '5%', 'priceImpactHigh'],
        ['12.345', true, '12.35%', 'priceImpactHigh'],
    ] as const)(
        'grades a %s%% price impact',
        (impact, hasHighPriceImpact, priceImpactDisplay, style) => {
            const quote = makeQuote({ priceImpact: new Decimal(impact) })

            const { result } = renderConfirmation(quote)

            expect(result.current.priceImpactWarning !== null).toBe(
                hasHighPriceImpact,
            )
            expect(result.current.isConfirmAllowed).toBe(!hasHighPriceImpact)
            expect(result.current.priceImpactDisplay).toBe(priceImpactDisplay)
            expect(result.current.priceImpactStyle).toBe(STYLES[style])
        },
    )
    it.each([
        ['1', false, 'priceImpactLow'],
        ['3', false, 'priceImpactMedium'],
        ['4', true, 'priceImpactHigh'],
    ] as const)(
        'grades a %s%% price impact by the remote thresholds',
        (impact, hasHighPriceImpact, style) => {
            Object.assign(thresholds, { low: 2, high: 4 })

            const { result } = renderConfirmation(
                makeQuote({ priceImpact: new Decimal(impact) }),
            )

            expect(result.current.priceImpactWarning !== null).toBe(
                hasHighPriceImpact,
            )
            expect(result.current.priceImpactStyle).toBe(STYLES[style])
        },
    )

    it('holds confirm on a quote with no price impact until acknowledged', () => {
        const { result } = renderConfirmation(makeQuote({ priceImpact: null }))
        expect(result.current.priceImpactWarning).toEqual({ kind: 'unknown' })
        expect(result.current.isConfirmAllowed).toBe(false)

        act(() => result.current.togglePriceImpactAcknowledgement())

        expect(result.current.isConfirmAllowed).toBe(true)
    })
})
