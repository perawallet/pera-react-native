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

import { useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import type { Decimal } from 'decimal.js'
import {
    swapFunnel,
    swapQuoteFailureOf,
    useCreateQuotesMutation,
    type SwapQuote,
    type SwapQuoteFailure,
} from '@perawallet/wallet-core-swaps'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import {
    isDecimalEqual,
    isNotFoundError,
    useDebouncedValue,
    type Nullable,
    displayUnitsToBaseUnits,
} from '@perawallet/wallet-core-shared'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'

// Debounce so typing an amount doesn't fire a quote request per keystroke.
const QUOTE_DEBOUNCE_MS = 500

type UseSwapQuotesParams = {
    /** The chain scope the quotes are for: the swapping account's. */
    scope: ChainScope
    /** When false, no quote is fetched (e.g. USDC selected in Add Funds). */
    enabled?: boolean
    /** Account that signs the swap; null until one is resolved. */
    swapperAddress: Nullable<string>
    fromAssetId: string
    toAssetId: string
    /** Where `toAssetId` lives; null or omitted means `scope`. */
    toAssetScope?: Nullable<ChainScope>
    /** Who receives the output; omitted means the swapper. */
    destinationAddress?: Nullable<string>
    /** Pay amount in display units (live value — the hook debounces it). */
    payAmount: Nullable<Decimal>
    payDecimals: Nullable<number>
    /** Slippage tolerance as a percent string (e.g. "1"); omit for none. */
    slippage?: Nullable<string>
}

const UNSUPPORTED_FAILURE: SwapQuoteFailure = { kind: 'unsupported' }
// One instance, so having no quotes doesn't look like a new set on each render.
const NO_QUOTES: SwapQuote[] = []

type UseSwapQuotesResult = {
    allQuotes: SwapQuote[]
    quotedAmount: Nullable<Decimal>
    isQuoteFetching: boolean
    /**
     * Why the last attempt for the current inputs gave no quote: the router
     * refused or answered with no offers, the server reported the pair as
     * unknown (404), or an asset of the pair doesn't exist on the active
     * network (e.g. a pair seeded on mainnet after switching to testnet).
     * Null while quoting or once offers arrive.
     */
    quoteFailure: Nullable<SwapQuoteFailure>
    /** Base units of the pay asset: the router's last floor for this pair, kept across edits until an amount under it is quoted. */
    pairMinimum: Nullable<Decimal>
    isQuoteError: boolean
    /** Clears the quotes and quotes the current inputs again. */
    reset: () => void
    /** Re-fetches quotes for the unchanged inputs (stale-quote recovery). */
    refresh: () => void
}

/**
 * Fetches swap quotes for (fromAsset → toAsset, fixed-input) with a debounce,
 * tracking the fetch state. Shared by the swap form and the card Add Funds
 * flow — it owns only the raw quote fetch; callers layer provider selection /
 * receive-amount derivation on top of `allQuotes`.
 */
export const useSwapQuotes = ({
    scope,
    enabled = true,
    swapperAddress,
    fromAssetId,
    toAssetId,
    toAssetScope,
    destinationAddress,
    payAmount,
    payDecimals,
    slippage,
}: UseSwapQuotesParams): UseSwapQuotesResult => {
    const receiveScope = toAssetScope ?? scope
    const receiver =
        destinationAddress === undefined ? swapperAddress : destinationAddress
    const {
        mutateAsync: createQuotes,
        isPending: isQuoteLoading,
        reset: resetQuoteMutation,
    } = useCreateQuotesMutation()
    const createQuotesRef = useRef(createQuotes)
    createQuotesRef.current = createQuotes

    // Tied to the pair it answered and matched on render: until a new pair is
    // checked and quoted, the old pair's offers must not be actionable.
    const [quoted, setQuoted] =
        useState<
            Nullable<{ quotes: SwapQuote[]; amount: Decimal; pairKey: string }>
        >(null)
    // Tied to the amount and pair it answered: during the debounce after an
    // edit, or the render after a pair change, the old failure (and its Retry)
    // must not sit next to the new inputs.
    const [failed, setFailed] = useState<
        Nullable<{
            failure: SwapQuoteFailure
            amount: Decimal
            pairKey: string
        }>
    >(null)
    const [knownMinimum, setKnownMinimum] =
        useState<Nullable<{ amount: Decimal; pairKey: string }>>(null)

    // Both assets must exist on the active network before quoting — a pair
    // seeded on another network (e.g. mainnet USDC after switching to
    // testnet) would just 404. fetchMissing resolves assets the user doesn't
    // hold through the per-network API, so absence after a successful lookup
    // is authoritative. A failed lookup is unknown, not absent: the router
    // decides. Empty ids while disabled so a caller that isn't quoting doesn't
    // pay the lookup (useAssetsQuery has no enabled option of its own).
    // Each asset is checked on its own scope: a cross-chain receive asset
    // lives on another chain.
    const payAssets = useAssetsQuery(scope, enabled ? [fromAssetId] : [], {
        fetchMissing: true,
    })
    const receiveAssets = useAssetsQuery(
        receiveScope,
        enabled ? [toAssetId] : [],
        { fetchMissing: true },
    )
    const isPairChecked = payAssets.isFetched && receiveAssets.isFetched
    const isPayKnownAbsent =
        payAssets.isFetched &&
        !payAssets.isError &&
        !payAssets.data.has(fromAssetId)
    const isReceiveKnownAbsent =
        receiveAssets.isFetched &&
        !receiveAssets.isError &&
        !receiveAssets.data.has(toAssetId)
    const isPairOnNetwork = !isPayKnownAbsent && !isReceiveKnownAbsent
    const isPairUnsupported = enabled && isPairChecked && !isPairOnNetwork

    // Pair the server said it can't quote (404) — don't re-fire on every
    // amount/dep change; only a pair/network change or reset() clears it.
    // State (not a ref) so the failure surfaces in render as quoteFailure.
    const [notFoundPair, setNotFoundPair] = useState<Nullable<string>>(null)
    const pairKey = `${toScopeKey(scope)}:${fromAssetId}:${toScopeKey(receiveScope)}:${toAssetId}`
    const pairQuoted = quoted?.pairKey === pairKey ? quoted : null
    const allQuotes = pairQuoted?.quotes ?? NO_QUOTES
    const quotedAmount = pairQuoted?.amount ?? null
    const { chainId, networkId } = scope
    const { chainId: receiveChainId, networkId: receiveNetworkId } =
        receiveScope

    const debouncedPayAmount = useDebouncedValue(
        payAmount,
        QUOTE_DEBOUNCE_MS,
        isDecimalEqual,
    )
    // A dep of the quote effect: an edit undone inside the debounce leaves
    // debouncedPayAmount unchanged, so only this settling re-runs the quote
    // that the edit's reset() cleared.
    const isDebouncing = !isDecimalEqual(payAmount, debouncedPayAmount)

    // Re-runs the quote effect with unchanged inputs — used when a quote
    // went stale at confirm time and the same amount needs a
    // fresh rate.
    const [refreshNonce, setRefreshNonce] = useState(0)
    const refresh = useCallback(() => setRefreshNonce(nonce => nonce + 1), [])

    const reset = useCallback(() => {
        setQuoted(null)
        setNotFoundPair(null)
        setFailed(null)
        resetQuoteMutation()
        // Without this, unchanged inputs would read as loading with nothing in flight.
        refresh()
    }, [resetQuoteMutation, refresh])

    useEffect(() => {
        // Clear a stale tombstone and bail — the state change re-runs the
        // effect, which then fetches once instead of racing a second fetch.
        if (notFoundPair !== null && notFoundPair !== pairKey) {
            setNotFoundPair(null)
            return
        }

        setFailed(null)

        if (
            !enabled ||
            !swapperAddress ||
            !receiver ||
            !debouncedPayAmount ||
            debouncedPayAmount.isZero() ||
            debouncedPayAmount.isNeg() ||
            payDecimals == null
        ) {
            setQuoted(null)
            return
        }

        if (!isPairChecked) return
        if (!isPairOnNetwork) {
            // A pair that left the network (e.g. a persisted mainnet asset
            // after switching to testnet) must not leave the previous
            // network's quotes actionable next to the error banner.
            setQuoted(null)
            return
        }
        if (notFoundPair === pairKey) return
        if (isDebouncing) return

        const amountInBaseUnits = displayUnitsToBaseUnits(
            debouncedPayAmount,
            payDecimals,
        )

        let cancelled = false

        const fetchQuotes = async () => {
            const requestedAt = Date.now()
            try {
                const result = await createQuotesRef.current({
                    sourceAsset: { chainId, networkId, assetId: fromAssetId },
                    destinationAsset: {
                        chainId: receiveChainId,
                        networkId: receiveNetworkId,
                        assetId: toAssetId,
                    },
                    sourceAmount: amountInBaseUnits,
                    sourceAddress: swapperAddress,
                    destinationAddress: receiver,
                    slippage: slippage ?? null,
                })

                if (cancelled) return

                if (result.length === 0) {
                    setFailed({
                        failure: { kind: 'no-route' },
                        amount: debouncedPayAmount,
                        pairKey,
                    })
                    setQuoted(null)
                    return
                }

                swapFunnel.quoted(result[0], requestedAt)
                setQuoted({
                    quotes: result,
                    amount: debouncedPayAmount,
                    pairKey,
                })
                // The floor moves with price; an accepted amount under it proves it stale.
                setKnownMinimum(known =>
                    known?.pairKey === pairKey &&
                    amountInBaseUnits.lessThan(known.amount)
                        ? null
                        : known,
                )
                Keyboard.dismiss()
            } catch (error) {
                if (cancelled) return
                if (isNotFoundError(error)) {
                    setNotFoundPair(pairKey)
                } else {
                    const failure = swapQuoteFailureOf(error)
                    setFailed({ failure, amount: debouncedPayAmount, pairKey })
                    if (failure.kind === 'amount-too-low' && failure.minimum) {
                        setKnownMinimum({ amount: failure.minimum, pairKey })
                    }
                }
                setQuoted(null)
            }
        }

        void fetchQuotes()

        return () => {
            cancelled = true
        }
    }, [
        enabled,
        swapperAddress,
        receiver,
        debouncedPayAmount,
        pairKey,
        fromAssetId,
        toAssetId,
        payDecimals,
        slippage,
        chainId,
        networkId,
        receiveChainId,
        receiveNetworkId,
        isPairChecked,
        isPairOnNetwork,
        notFoundPair,
        refreshNonce,
        isDebouncing,
    ])

    const failureForAmount =
        failed !== null &&
        failed.pairKey === pairKey &&
        isDecimalEqual(payAmount, failed.amount)
            ? failed.failure
            : null
    const pairMinimum =
        knownMinimum?.pairKey === pairKey ? knownMinimum.amount : null
    const quoteFailure: Nullable<SwapQuoteFailure> =
        isPairUnsupported || notFoundPair === pairKey
            ? UNSUPPORTED_FAILURE
            : failureForAmount
    const isQuoteError = quoteFailure !== null
    const blockedReason = quoteFailure?.kind
    useEffect(() => {
        if (blockedReason) swapFunnel.blocked(chainId, blockedReason)
    }, [blockedReason, chainId])
    const hasUnresolvedQuote =
        payAmount !== null &&
        !payAmount.isZero() &&
        !payAmount.isNeg() &&
        !isDecimalEqual(payAmount, quotedAmount) &&
        !isQuoteError
    const isQuoteFetching =
        enabled && (isQuoteLoading || isDebouncing || hasUnresolvedQuote)

    return {
        allQuotes,
        quotedAmount,
        isQuoteFetching,
        quoteFailure,
        pairMinimum,
        isQuoteError,
        reset,
        refresh,
    }
}
