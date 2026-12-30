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

import { useMemo } from 'react'
import { Decimal } from 'decimal.js'
import { type Nullable, type Optional } from '@perawallet/wallet-core-shared'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    useAssetsQuery,
    formatAssetAmount,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { useRemoteConfig } from '@perawallet/wallet-core-remote-config'
import {
    formatSwapRate,
    hasHighPriceImpact,
    type PriceImpactWarning,
    readSwapPriceImpactThresholds,
    swapRate,
    scopeOfSwapAsset,
    useSwapSourceCostQuery,
    type SwapQuote,
    useSwapAccount,
} from '@perawallet/wallet-core-swaps'
import { useHaptics } from '@hooks/useHaptics'
import { useHapticOnCrossing } from '@hooks/useHapticOnCrossing'
import { useLanguage } from '@hooks/useLanguage'
import type { SwapExecutionStatus } from '../../hooks/useSwapExecution'
import { formatSwapFee, formatSwapSlippage } from '../../utils/formatSwapFee'
import { usePriceImpactAcknowledgement } from '../../hooks/usePriceImpactAcknowledgement'
import { useStyles } from './styles'
import { useSwapNetworkFeeWarning } from './useSwapNetworkFeeWarning'

type UseSwapConfirmationParams = {
    scope: ChainScope
    quote: SwapQuote
    swapStatus: SwapExecutionStatus
}

type UseSwapConfirmationResult = {
    swapAccount: Nullable<WalletAccount>
    /** The destination network of a cross-chain swap, paid to the swap account; null on a same-chain swap. */
    receiveScope: Nullable<ChainScope>
    inAsset: Optional<PeraAsset>
    outAsset: Optional<PeraAsset>
    isProcessing: boolean
    payDisplay: string
    receiveDisplay: string
    /** In the preferred currency; null until a rate resolves. */
    payFiatValue: Nullable<Decimal>
    receiveFiatValue: Nullable<Decimal>
    /** Null when an asset's decimals are unknown. */
    rateDisplay: Nullable<string>
    /** Null when the route sets no minimum. */
    minimumReceivedDisplay: Nullable<string>
    /** Null when the quote carries no Pera fee. */
    peraFeeDisplay: Nullable<string>
    /** Null when the quote carries no provider fee: some providers price theirs into the rate. */
    providerFeeDisplay: Nullable<string>
    /** The source chain's own estimate, else the quote's source-chain fee; null while that estimate loads, or when neither has one. */
    networkFeeDisplay: Nullable<string>
    /** Non-null while the account can't pay the source chain's fee: confirm stays off. */
    insufficientFeeMessage: Nullable<string>
    /** Set when the network fee is more than 10% of the swap's value; confirm stays on. */
    highNetworkFeeMessage: Nullable<string>
    slippageDisplay: string
    /** Null when the quote needs no extra confirmation. */
    priceImpactWarning: Nullable<PriceImpactWarning>
    isPriceImpactAcknowledged: boolean
    isConfirmAllowed: boolean
    togglePriceImpactAcknowledgement: () => void
    /** Null when the route reports no price impact. */
    priceImpactDisplay: Nullable<string>
    priceImpactStyle: object
    /** Set on a cross-chain swap, whose payout lands after this sheet closes. */
    crossChainNote: Nullable<string>
}

export const useSwapConfirmation = ({
    scope,
    quote,
    swapStatus,
}: UseSwapConfirmationParams): UseSwapConfirmationResult => {
    const styles = useStyles()
    const { t } = useLanguage()
    const haptics = useHaptics()
    const { low: lowImpactThreshold, high: highImpactThreshold } =
        readSwapPriceImpactThresholds(useRemoteConfig())
    const swapAccount = useSwapAccount()
    const { usdToPreferred } = useCurrency(scope)
    const { sourceCost, isLoading: isSourceCostLoading } =
        useSwapSourceCostQuery({ quote, scope })

    const assetInId = quote.assetIn.assetId
    const assetOutId = quote.assetOut.assetId
    const { data: inAssets } = useAssetsQuery(scope, [assetInId], {
        fetchMissing: true,
    })
    const { data: outAssets } = useAssetsQuery(
        scopeOfSwapAsset(quote.assetOut.ref),
        [assetOutId],
        { fetchMissing: true },
    )
    const receiveScope = useMemo<Nullable<ChainScope>>(
        () =>
            quote.routeKind === 'cross-chain'
                ? scopeOfSwapAsset(quote.request.destinationAsset)
                : null,
        [quote],
    )

    const inAsset = inAssets?.get(assetInId)
    const outAsset = outAssets?.get(assetOutId)

    const isProcessing =
        swapStatus === 'preparing' ||
        swapStatus === 'signing' ||
        swapStatus === 'submitting' ||
        swapStatus === 'updating-status'

    const payDisplay = useMemo(() => {
        if (!quote.amountIn) return '-'
        return formatAssetAmount(quote.amountIn, {
            decimals: quote.assetIn.decimals,
        })
    }, [quote.amountIn, quote.assetIn])

    const receiveDisplay = useMemo(() => {
        if (!quote.amountOut) return '-'
        return formatAssetAmount(quote.amountOut, {
            decimals: quote.assetOut.decimals,
        })
    }, [quote.amountOut, quote.assetOut])

    // No rate yet gives null, so the fiat line is omitted rather than quoting
    // the swap at 0.
    const payFiatValue = useMemo(
        () =>
            quote.amountInUsdValue
                ? usdToPreferred(new Decimal(quote.amountInUsdValue))
                : null,
        [quote.amountInUsdValue, usdToPreferred],
    )

    const receiveFiatValue = useMemo(
        () =>
            quote.amountOutUsdValue
                ? usdToPreferred(new Decimal(quote.amountOutUsdValue))
                : null,
        [quote.amountOutUsdValue, usdToPreferred],
    )

    const rateDisplay = useMemo(
        () => (swapRate(quote) ? formatSwapRate(quote) : null),
        [quote],
    )

    const minimumReceivedDisplay = useMemo(() => {
        if (!quote.minimumAmountOut) return null
        return formatAssetAmount(quote.minimumAmountOut, quote.assetOut)
    }, [quote.minimumAmountOut, quote.assetOut])

    const peraFeeDisplay = useMemo(() => formatSwapFee(quote, 'pera'), [quote])

    const providerFeeDisplay = useMemo(
        () => formatSwapFee(quote, 'provider'),
        [quote],
    )

    const networkFeeDisplay = useMemo(() => {
        if (!sourceCost) {
            return isSourceCostLoading
                ? null
                : formatSwapFee(quote, 'network', scope)
        }
        const { networkFee, nativeDecimals, nativeSymbol } = sourceCost
        return formatAssetAmount(networkFee, {
            decimals: nativeDecimals,
            unitName: nativeSymbol,
        })
    }, [sourceCost, isSourceCostLoading, quote, scope])

    const insufficientFeeMessage = sourceCost?.shortfall
        ? t('swap.quote.insufficient_network_fee', {
              symbol: sourceCost.nativeSymbol,
          })
        : null

    const highNetworkFeeMessage = useSwapNetworkFeeWarning({
        quote,
        scope,
        sourceCost,
        isSourceCostLoading,
    })

    const slippageDisplay = useMemo(
        () =>
            quote.request.slippage
                ? formatSwapSlippage(quote)
                : t('swap.provider.auto_label'),
        [quote, t],
    )

    const isPriceImpactHigh = hasHighPriceImpact(quote, highImpactThreshold)

    const {
        warning: priceImpactWarning,
        isAcknowledged: isPriceImpactAcknowledged,
        isConfirmAllowed,
        toggle: togglePriceImpactAcknowledgement,
    } = usePriceImpactAcknowledgement(quote)

    useHapticOnCrossing(
        priceImpactWarning !== null && priceImpactWarning.kind !== 'unknown',
        haptics.warning,
    )

    const priceImpactDisplay = useMemo(() => {
        if (!quote.priceImpact) return null
        return `${quote.priceImpact.toDecimalPlaces(2).toString()}%`
    }, [quote.priceImpact])

    const priceImpactStyle = useMemo(() => {
        if (!quote.priceImpact) return styles.detailValue
        if (quote.priceImpact.lessThan(lowImpactThreshold))
            return styles.priceImpactLow
        if (!isPriceImpactHigh) return styles.priceImpactMedium
        return styles.priceImpactHigh
    }, [quote.priceImpact, lowImpactThreshold, isPriceImpactHigh, styles])

    const crossChainNote = useMemo(() => {
        if (!receiveScope) return null
        const { chainId } = receiveScope
        return t('swap.quote.cross_chain_note', {
            asset: quote.assetOut.unitName ?? quote.assetOut.assetId,
            network: chainDisplayNameOf(chainId) ?? chainId,
        })
    }, [receiveScope, quote.assetOut, t])

    return {
        swapAccount,
        receiveScope,
        inAsset,
        outAsset,
        isProcessing,
        payDisplay,
        receiveDisplay,
        payFiatValue,
        receiveFiatValue,
        rateDisplay,
        minimumReceivedDisplay,
        peraFeeDisplay,
        providerFeeDisplay,
        networkFeeDisplay,
        insufficientFeeMessage,
        highNetworkFeeMessage,
        slippageDisplay,
        priceImpactWarning,
        isPriceImpactAcknowledged,
        isConfirmAllowed,
        togglePriceImpactAcknowledgement,
        priceImpactDisplay,
        priceImpactStyle,
        crossChainNote,
    }
}
