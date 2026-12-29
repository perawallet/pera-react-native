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

import { useCallback, useMemo } from 'react'
import type { Decimal } from 'decimal.js'
import {
    chainAccountOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    formatSwapRate,
    pickBestByAmountOut,
    type SwapQuote,
} from '@perawallet/wallet-core-swaps'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import {
    useSwapExecution,
    useSwapQuotes,
    type SwapQuoteErrorProps,
} from '@modules/swap'
import { useCardScope } from '../../hooks/useCardScope'

const SWAPPING_STATUSES = new Set([
    'preparing',
    'signing',
    'submitting',
    'updating-status',
])

type CardAddFundsSwapOutcome =
    | { kind: 'success' }
    | { kind: 'cancelled' }
    // Shared-account swap proposed; co-signer must approve before it submits.
    | { kind: 'pending-cosign' }
    // title is only set for a resolved submission-phase failure; other
    // phases fall back to the caller's default title.
    | {
          kind: 'error'
          message: string
          title?: string
          isPartlySent?: boolean
      }
    // An earlier attempt for this swap is still being verified — nothing was
    // re-signed or broadcast, and the user needs to be told why.
    | { kind: 'verifying' }
    // The quote outlived its TTL before Confirm; nothing ran. The caller
    // refreshes and asks the user to confirm the new rate.
    | { kind: 'stale-quote'; hasHigherFee?: boolean }

type UseCardAddFundsSwapParams = {
    account: Nullable<WalletAccount>
    sourceAssetId: string
    sourceDecimals: number
    usdcAssetId: string
    usdcDecimals: number
    /** Amount in the source asset's display units (0 when empty). */
    amount: Decimal
    /** Only fetch/execute when a non-USDC source is selected. */
    enabled: boolean
}

type UseCardAddFundsSwapResult = {
    quote: Nullable<SwapQuote>
    /** e.g. "1 ALGO ≈ 0.30 USDC". */
    rate: Nullable<string>
    /** Quoted USDC output in display units. */
    usdcOut: Nullable<Decimal>
    isQuoteFetching: boolean
    /** Set when the last attempt for these inputs gave no quote. */
    quoteError: Nullable<SwapQuoteErrorProps>
    isSwapping: boolean
    executeSwap: () => Promise<CardAddFundsSwapOutcome>
    /** Re-fetches the quote for the same inputs. */
    refreshQuote: () => void
}

/**
 * Quote + execution glue for the Add Funds internal swap (any asset → USDC).
 * Fetches quotes via the shared `useSwapQuotes` (fixed-input, output pinned to
 * USDC), picks the best one, and runs it through `useSwapExecution`.
 */
export const useCardAddFundsSwap = ({
    account,
    sourceAssetId,
    sourceDecimals,
    usdcAssetId,
    usdcDecimals,
    amount,
    enabled,
}: UseCardAddFundsSwapParams): UseCardAddFundsSwapResult => {
    const cardScope = useCardScope()
    const {
        allQuotes,
        isQuoteFetching,
        quoteFailure,
        refresh: refreshQuote,
    } = useSwapQuotes({
        scope: cardScope,
        enabled,
        swapperAddress:
            (account && chainAccountOf(account, ALGORAND_CHAIN_ID)?.address) ??
            null,
        fromAssetId: sourceAssetId,
        toAssetId: usdcAssetId,
        payAmount: amount,
        payDecimals: sourceDecimals,
    })

    const quote = useMemo(() => pickBestByAmountOut(allQuotes), [allQuotes])
    const rate = useMemo(() => (quote ? formatSwapRate(quote) : null), [quote])
    const usdcOut = useMemo(
        () =>
            quote?.amountOut
                ? baseUnitsToDisplayUnits(quote.amountOut, usdcDecimals)
                : null,
        [quote, usdcDecimals],
    )

    const { execute, status } = useSwapExecution()
    const isSwapping = SWAPPING_STATUSES.has(status)

    const executeSwap =
        useCallback(async (): Promise<CardAddFundsSwapOutcome> => {
            if (!quote) {
                return { kind: 'error', message: '' }
            }
            const outcome = await execute(quote)
            if (outcome.kind === 'success') return { kind: 'success' }
            if (outcome.kind === 'cancelled') return { kind: 'cancelled' }
            if (outcome.kind === 'pending-cosign') {
                return { kind: 'pending-cosign' }
            }
            if (outcome.kind === 'stale-quote') {
                return {
                    kind: 'stale-quote',
                    ...(outcome.hasHigherFee && { hasHigherFee: true }),
                }
            }
            if (outcome.kind === 'verifying-previous') {
                return { kind: 'verifying' }
            }
            return {
                kind: 'error',
                message: outcome.message,
                title: outcome.title,
                isPartlySent: outcome.isPartlySent,
            }
        }, [quote, execute])

    return {
        quote,
        rate,
        usdcOut,
        isQuoteFetching,
        quoteError: quoteFailure && {
            failure: quoteFailure,
            scope: cardScope,
            payAssetId: sourceAssetId,
            receiveScope: cardScope,
            receiveAssetId: usdcAssetId,
            onRetry: refreshQuote,
        },
        isSwapping,
        executeSwap,
        refreshQuote,
    }
}
