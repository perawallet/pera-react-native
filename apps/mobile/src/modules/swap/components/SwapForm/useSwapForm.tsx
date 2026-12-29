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

import { useState, useCallback, useRef, useEffect, useMemo } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { Decimal } from 'decimal.js'
import {
    useAccountAssetBalanceQuery,
    addressOn,
    useAccountBalancesInvalidator,
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    toScopeKey,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { nativeAssetFor, useAssetsQuery } from '@perawallet/wallet-core-assets'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { useSpendableBalanceQuery } from '@perawallet/wallet-core-transactions'
import {
    canSwapCrossChain,
    isSwapQuoteOrdered,
    peraFeeInSourceAsset,
    pickBestByAmountOut,
    swapAdapterFor,
    swapFunnel,
    swapPayoutAddressOn,
    useSwapAccount,
    useSwapFeeReservesQuery,
    useSwaps,
    type SwapQuote,
    type SwapQuoteFailure,
    type SwapConfigurationResult,
} from '@perawallet/wallet-core-swaps'
import {
    isDecimalEqual,
    type Nullable,
    baseUnitsToDisplayUnits,
    displayUnitsToBaseUnits,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useToast } from '@hooks/useToast'
import { useHaptics } from '@hooks/useHaptics'
import { useHapticOnCrossing } from '@hooks/useHapticOnCrossing'
import { useLanguage } from '@hooks/useLanguage'
import {
    clearTabResumeIntent,
    completeTabResume,
    registerTabResumeIntent,
} from '@utils/tabResumeIntent'
import { useSwapQuotes } from '../../hooks/useSwapQuotes'
import { useSwapReceiveTarget } from '../../hooks/useSwapReceiveTarget'
import { useSwapSourceChains } from '../../hooks/useSwapSourceChains'
import {
    SwapAssetSelectionContent,
    type SwapAssetSelection,
} from '../SwapAssetSelectionContent'
import { SwapConfigurationContent } from '../SwapConfigurationContent'
import {
    SwapConfirmationContent,
    type SwapConfirmationResult,
} from '../SwapConfirmationContent'
import {
    SwapProviderContent,
    type SwapProviderResult,
} from '../SwapProviderContent'
import { useSwapMinimum } from './useSwapMinimum'

const ZERO = new Decimal(0)

type UseSwapFormResult = {
    swapAccount: Nullable<WalletAccount>
    payAssetId: string
    receiveAssetId: string
    /** Where the receive asset lives: the swap scope, or another chain's. */
    receiveScope: ChainScope
    /** Why the pair can't flip, shown on press and read by screen readers; null when it can. */
    flipUnavailableReason: Nullable<string>
    isChainShown: boolean
    /** Names the network the swap enables on the account; null when it is already on it. */
    enableNetworkNote: Nullable<string>
    payAmount: Nullable<Decimal>
    receiveAmount: Nullable<Decimal>
    payBalance: Nullable<Decimal>
    receiveBalance: Nullable<Decimal>
    isQuoteFetching: boolean
    quoteFailure: Nullable<SwapQuoteFailure>
    selectedQuote: Nullable<SwapQuote>
    providerSelectionMode: 'auto' | 'manual'
    canChooseProvider: boolean
    canSwap: boolean
    /** Pay amount exceeds what the account actually holds of the pay asset. */
    hasInsufficientBalance: boolean
    isLocalCurrencyInput: boolean
    /** The router refused the amount as too small, named a minimum, and the account can spend at least that. */
    canUseMinimum: boolean
    /** The router's minimum is more than the account can spend. */
    isMinimumAboveSpendable: boolean
    handleRetryQuote: () => void
    handleUseMinimum: () => void
    handlePayAmountChange: (amount: Nullable<Decimal>) => void
    handleSwapDirection: () => void
    handleMaxPress: () => void
    handleOpenPayAssetSelection: () => void
    handleOpenReceiveAssetSelection: () => void
    handleOpenConfig: () => void
    handleOpenProvider: () => void
    handleOpenConfirm: () => void
}

/**
 * A swap a browser tab resumes from the extension popup, where it was already
 * on its confirmation: the amount (display units) to restore once the pay
 * asset settles, after which the form reopens the confirmation.
 */
export type SwapFormInitialPayAmount = {
    chainId: ChainId
    assetId: string
    amount: Decimal
}

export const useSwapForm = (
    scope: ChainScope,
    initialPayAmount?: SwapFormInitialPayAmount,
): UseSwapFormResult => {
    const {
        fromAsset,
        toAsset,
        slippage,
        isLocalCurrencyInput,
        pairAccountId,
        setFromAsset,
        setToAsset,
        setSourceAsset,
        setAccountPair,
        flipAcrossChains,
        takeFlippedPayAmount,
        setSlippage,
        setIsLocalCurrencyInput,
        resetAssetPair,
    } = useSwaps(scope)
    const [payAmount, setPayAmount] = useState<Nullable<Decimal>>(null)
    const [receiveAmount, setReceiveAmount] = useState<Nullable<Decimal>>(null)
    const [selectedProviderName, setSelectedProviderName] =
        useState<Nullable<string>>(null)
    const { request: requestBottomSheet } = useBottomSheet()
    const swapAccount = useSwapAccount()
    const accounts = useAllAccounts()
    const selectedAddress = swapAccount
        ? addressOn(swapAccount, scope)
        : undefined
    const nativeAssetId = nativeAssetFor(scope.chainId).assetId
    // Only a MAX or percentage fill follows the balance and the quote's fee; a
    // typed amount stays as typed and fails at the balance checks instead.
    const isPercentageFillRef = useRef(false)
    // The swap the confirmation sends enters the ledger as in flight and takes
    // the spendable balance with it; following that drop would clear the amount
    // and say the balance is too low while the swap goes through.
    const [isConfirming, setIsConfirming] = useState(false)
    // State lags a same-tick second tap, which would open a second sheet on one quote.
    const isConfirmInFlightRef = useRef(false)

    const { invalidate: invalidateAccountBalances } =
        useAccountBalancesInvalidator()
    const { successToast, errorToast, infoToast } = useToast()
    const haptics = useHaptics()
    const { t } = useLanguage()

    const { data: payAssets } = useAssetsQuery(scope, [fromAsset], {
        fetchMissing: true,
    })
    const payAsset = payAssets?.get(fromAsset)

    const {
        data: payAssetBalance,
        isFetched: isPayBalanceFetched,
        isError: isPayBalanceError,
    } = useAccountAssetBalanceQuery(swapAccount ?? undefined, fromAsset, scope)
    const sourceChainIds = useSwapSourceChains(swapAccount)
    const {
        receiveScope,
        isCrossChain,
        receivingAddress,
        shouldEnableReceiveChain,
    } = useSwapReceiveTarget(scope)
    const { data: receiveAssetBalance } = useAccountAssetBalanceQuery(
        swapAccount ?? undefined,
        toAsset,
        receiveScope,
    )

    // A percentage of what the account can spend, less the chain's fee reserve
    // and, for a first holding of the receive asset, the reserve it locks. An
    // unsettled receive balance reserves too: short of MAX beats failing at
    // confirm. A holding on another chain locks nothing on this one.
    const swapAdapter = swapAdapterFor(scope)
    // A token's MAX is its whole balance, so only the native coin reads the fee.
    const isNativePay = fromAsset === nativeAssetId
    const feeReserveScopes = useMemo(
        () => (isNativePay ? [scope] : []),
        [isNativePay, scope],
    )
    const {
        reserves: [feeReserve],
    } = useSwapFeeReservesQuery(feeReserveScopes)
    const maxAmountFeeReserve = isNativePay ? feeReserve : ZERO
    const { data: spendable, isPending: isSpendablePending } =
        useSpendableBalanceQuery(
            swapAccount && maxAmountFeeReserve
                ? {
                      account: swapAccount,
                      asset: { chainId: scope.chainId, assetId: fromAsset },
                      scope,
                      fee:
                          isCrossChain || receiveAssetBalance
                              ? maxAmountFeeReserve
                              : maxAmountFeeReserve.add(
                                    swapAdapter.holdingReserve(scope),
                                ),
                  }
                : undefined,
        )

    const {
        allQuotes,
        quotedAmount,
        isQuoteFetching,
        quoteFailure,
        pairMinimum,
        reset: resetQuotes,
        refresh: refreshQuotes,
    } = useSwapQuotes({
        scope,
        swapperAddress: selectedAddress ?? null,
        fromAssetId: fromAsset,
        toAssetId: toAsset,
        toAssetScope: receiveScope,
        destinationAddress: receivingAddress,
        payAmount,
        payDecimals: payAsset?.decimals ?? null,
        slippage,
    })

    const bestQuote = useMemo(() => pickBestByAmountOut(allQuotes), [allQuotes])
    const canChooseProvider = useMemo(
        () => new Set(allQuotes.map(quote => quote.provider)).size > 1,
        [allQuotes],
    )

    // When a manually selected provider drops from the latest quote set, fall
    // back to the best quote for display and reset selection state to null so
    // providerSelectionMode reports 'auto'.
    const selectedQuote = useMemo<Nullable<SwapQuote>>(() => {
        if (selectedProviderName === null) return bestQuote
        const match = pickBestByAmountOut(
            allQuotes.filter(quote => quote.provider === selectedProviderName),
        )
        return match ?? bestQuote
    }, [allQuotes, selectedProviderName, bestQuote])

    const providerSelectionMode: 'auto' | 'manual' = useMemo(() => {
        if (selectedProviderName === null) return 'auto'
        const matchExists = allQuotes.some(
            quote => quote.provider === selectedProviderName,
        )
        return matchExists ? 'manual' : 'auto'
    }, [allQuotes, selectedProviderName])

    useEffect(() => {
        if (selectedProviderName === null) return
        const matchExists = allQuotes.some(
            quote => quote.provider === selectedProviderName,
        )
        if (!matchExists) setSelectedProviderName(null)
    }, [allQuotes, selectedProviderName])

    useEffect(() => {
        if (!selectedQuote?.amountOut) {
            setReceiveAmount(null)
            return
        }
        const receiveDecimals = selectedQuote.assetOut.decimals ?? 0
        setReceiveAmount(
            baseUnitsToDisplayUnits(selectedQuote.amountOut, receiveDecimals),
        )
    }, [selectedQuote])

    const resetAmounts = useCallback(() => {
        isPercentageFillRef.current = false
        setPayAmount(null)
        setReceiveAmount(null)
        setSelectedProviderName(null)
        resetQuotes()
    }, [resetQuotes])

    // The pair lives in the store while the balance behind it is per-account, so
    // carrying it across an account switch leaves the amounts describing the old
    // account and MAX quoting an asset the new one may not hold. Reset to the
    // default pair — the state a relaunch produced, which is what worked.
    const previousAddressRef = useRef(selectedAddress)
    useEffect(() => {
        const address = selectedAddress
        if (previousAddressRef.current === address) return
        previousAddressRef.current = address
        resetAmounts()
        // A pick that also chose the account made the pair for it.
        if (swapAccount?.id !== pairAccountId) resetAssetPair()
    }, [
        selectedAddress,
        swapAccount?.id,
        pairAccountId,
        resetAmounts,
        resetAssetPair,
    ])

    // The typed amount is denominated in the pay asset, so it cannot survive
    // the pay asset changing: quoting the old number against the new asset's
    // decimals produces a wrong quote. The pair also changes outside this hook
    // (pair-history and top-pair taps write straight into the store), hence an
    // effect on the store value rather than only the selection handler.
    // handleSwapDirection opts out by pre-setting the ref: its carry of the
    // amounts across the flip is deliberate.
    const previousFromAssetRef = useRef(fromAsset)
    useEffect(() => {
        if (previousFromAssetRef.current === fromAsset) return
        previousFromAssetRef.current = fromAsset
        resetAmounts()
    }, [fromAsset, resetAmounts])

    // Must follow the reset above: the route's pay asset lands in the store
    // after mount, and that change clears the amounts, so a resumed amount is
    // applied only once the store holds its asset. An asset id alone doesn't
    // settle that: every EVM chain's native asset shares one, and this form can
    // mount on the previous chain before the route's chain is pinned.
    const pendingPayAmountRef = useRef(initialPayAmount)
    const shouldReopenConfirmRef = useRef(false)
    useEffect(() => {
        const pending = pendingPayAmountRef.current
        // Asset ids repeat across chains: `native` on Base is not `native` here.
        if (
            !pending ||
            pending.chainId !== scope.chainId ||
            fromAsset !== pending.assetId
        ) {
            return
        }
        pendingPayAmountRef.current = undefined
        shouldReopenConfirmRef.current = true
        setPayAmount(pending.amount)
    }, [fromAsset, scope.chainId])

    // A cross-chain flip remounts the form on the new chain, so its amount
    // arrives through the store. It never reopens a confirmation.
    useEffect(() => {
        const flipped = takeFlippedPayAmount(scope.chainId, fromAsset)
        if (flipped) setPayAmount(flipped)
    }, [scope.chainId, fromAsset, takeFlippedPayAmount])

    // Leaving the tab must clear the form: the screen stays mounted, so without
    // this the next visit opens on the previous session's amounts. A source
    // chain change remounts the form while focused, and must keep what it set.
    const { isFocused } = useAppNavigation()
    useFocusEffect(
        useCallback(
            () => () => {
                if (isFocused()) return
                resetAmounts()
                resetAssetPair()
            },
            [isFocused, resetAmounts, resetAssetPair],
        ),
    )

    const hasInsufficientBalance = useMemo(() => {
        // Wait for the query to settle: the balance mapper reports zero while
        // asset metadata is still syncing, which would flash a false warning.
        if (payAmount === null || !isPayBalanceFetched) return false
        // A submitted swap spends the balance before the sheet hands back its
        // result and the form resets; the confirmed amount isn't an entry error.
        if (isConfirming) return false
        // `isFetched` is also true once a fetch has *failed*, where data is null
        // — treating that as a zero balance would blame the user's holding for a
        // failed load, and block the swap on it.
        if (isPayBalanceError) return false
        // Settled with no holding row means the account never opted in — a zero
        // balance, which is the case this warning exists for.
        const available = payAssetBalance?.amount ?? new Decimal(0)
        return payAmount.greaterThan(available)
    }, [
        payAmount,
        payAssetBalance?.amount,
        isPayBalanceFetched,
        isPayBalanceError,
        isConfirming,
    ])

    // The cue marks the user typing past their holding. An amount that arrived
    // any other way (a flip, a resume) or on another pay asset is not entry.
    const [enteredAmount, setEnteredAmount] =
        useState<Nullable<{ amount: Nullable<Decimal>; assetId: string }>>(null)
    const isInsufficientByEntry =
        hasInsufficientBalance &&
        enteredAmount !== null &&
        enteredAmount.amount === payAmount &&
        enteredAmount.assetId === fromAsset
    useHapticOnCrossing(isInsufficientByEntry, haptics.error)
    useEffect(() => {
        if (hasInsufficientBalance) {
            swapFunnel.blocked(scope.chainId, 'insufficient_balance')
        }
    }, [hasInsufficientBalance, scope.chainId])

    const canSwap = useMemo(
        () =>
            selectedQuote !== null &&
            payAmount !== null &&
            payAmount.greaterThan(0) &&
            !hasInsufficientBalance &&
            !isQuoteFetching,
        [selectedQuote, payAmount, hasInsufficientBalance, isQuoteFetching],
    )

    const handlePayAmountChange = useCallback(
        (amount: Nullable<Decimal>) => {
            // Editing takes over from a resume: no confirmation over a change.
            shouldReopenConfirmRef.current = false
            isPercentageFillRef.current = false
            setPayAmount(amount)
            setEnteredAmount({ amount, assetId: fromAsset })
            if (amount?.greaterThan(0)) {
                swapFunnel.amountEntered(scope.chainId, 'typed')
            }
            if (
                !isDecimalEqual(amount, quotedAmount) &&
                !isDecimalEqual(amount, payAmount)
            ) {
                resetQuotes()
                setReceiveAmount(null)
            }
        },
        [payAmount, quotedAmount, resetQuotes, fromAsset, scope.chainId],
    )

    const flipUnavailableReason =
        !isCrossChain || sourceChainIds.includes(receiveScope.chainId)
            ? null
            : t('swap.form.flip_unavailable_body', {
                  network:
                      chainDisplayNameOf(receiveScope.chainId) ??
                      receiveScope.chainId,
              })

    const handleSwapDirection = useCallback(() => {
        if (flipUnavailableReason) {
            infoToast(
                t('swap.form.flip_unavailable_title'),
                flipUnavailableReason,
            )
            return
        }
        haptics.light()
        if (isCrossChain) {
            flipAcrossChains({
                sourceChainId: receiveScope.chainId,
                fromAsset: toAsset,
                toAsset: fromAsset,
                toAssetScope: scope,
                payAmount: receiveAmount,
            })
            return
        }
        previousFromAssetRef.current = toAsset
        isPercentageFillRef.current = false
        setFromAsset(toAsset)
        setToAsset(fromAsset)
        setPayAmount(receiveAmount)
        setReceiveAmount(null)
        setSelectedProviderName(null)
        resetQuotes()
    }, [
        flipUnavailableReason,
        isCrossChain,
        infoToast,
        t,
        receiveScope.chainId,
        scope,
        haptics,
        flipAcrossChains,
        fromAsset,
        toAsset,
        receiveAmount,
        setFromAsset,
        setToAsset,
        resetQuotes,
    ])

    const showBalanceTooLow = useCallback(() => {
        infoToast(
            t('swap.form.balance_too_low_title'),
            t('swap.form.balance_too_low_body', {
                unit: payAsset?.unitName ?? fromAsset,
            }),
        )
    }, [infoToast, t, payAsset, fromAsset])

    const fillMinimum = useCallback(
        (amount: Decimal) => {
            shouldReopenConfirmRef.current = false
            isPercentageFillRef.current = false
            setPayAmount(amount)
            swapFunnel.amountEntered(scope.chainId, 'minimum')
        },
        [scope.chainId],
    )
    const {
        liftToMinimum,
        canUseMinimum,
        isMinimumAboveSpendable,
        handleUseMinimum,
    } = useSwapMinimum({
        pairMinimum,
        quoteFailure,
        spendableMax: spendable?.max ?? null,
        payDecimals: payAsset?.decimals ?? 0,
        onFillMinimum: fillMinimum,
    })

    const applyPercentageAmount = useCallback(
        (percentage: number) => {
            if (!selectedAddress) return
            // Every silent return here reads as a dead button, so say why.
            if (!payAssetBalance?.amount || payAssetBalance.amount.isZero()) {
                infoToast(
                    t('swap.form.no_balance_title'),
                    t('swap.form.no_balance_body', {
                        unit: payAsset?.unitName ?? fromAsset,
                    }),
                )
                return
            }
            // Pending includes the previous pay asset's max, kept as placeholder.
            if (!spendable || isSpendablePending) {
                errorToast(
                    t('swap.form.percentage_error_title'),
                    t('swap.form.percentage_error_body'),
                )
                return
            }
            const amount = liftToMinimum(
                spendable.max.mul(percentage).div(100).floor(),
            )
            if (amount.isZero()) {
                // Fee reserves can consume the whole balance; filling the
                // field with 0 would read as a dead button too.
                showBalanceTooLow()
                return
            }
            isPercentageFillRef.current = true
            swapFunnel.amountEntered(
                scope.chainId,
                percentage === 100 ? 'max' : 'percent',
            )
            setPayAmount(
                baseUnitsToDisplayUnits(amount, payAsset?.decimals ?? 0),
            )
        },
        [
            selectedAddress,
            scope.chainId,
            fromAsset,
            payAsset,
            payAssetBalance,
            spendable,
            isSpendablePending,
            infoToast,
            errorToast,
            showBalanceTooLow,
            liftToMinimum,
            t,
        ],
    )

    // The Pera fee is known only once a quote answers, and it is charged on top
    // of the amount, so a fill with no room left for it shrinks and re-quotes.
    // Shrink only: the smaller amount's lower fee must not grow it back into
    // another request.
    useEffect(() => {
        if (!isPercentageFillRef.current || isConfirming) return
        if (!payAmount || !spendable || isSpendablePending) return
        const decimals = payAsset?.decimals ?? 0
        const amount = displayUnitsToBaseUnits(payAmount, decimals)
        const peraFee = selectedQuote?.request.sourceAmount.equals(amount)
            ? peraFeeInSourceAsset(selectedQuote)
            : new Decimal(0)
        const ceiling = spendable.max.sub(peraFee)
        if (amount.lessThanOrEqualTo(ceiling)) return
        if (ceiling.lessThanOrEqualTo(0)) {
            resetAmounts()
            showBalanceTooLow()
            return
        }
        setPayAmount(baseUnitsToDisplayUnits(ceiling.floor(), decimals))
        setReceiveAmount(null)
        resetQuotes()
    }, [
        payAmount,
        payAsset?.decimals,
        selectedQuote,
        spendable,
        isSpendablePending,
        isConfirming,
        resetAmounts,
        resetQuotes,
        showBalanceTooLow,
    ])

    const handleMaxPress = useCallback(() => {
        applyPercentageAmount(100)
    }, [applyPercentageAmount])

    const applyPaySelection = useCallback(
        (selection: SwapAssetSelection) => {
            if (
                selection.accountId &&
                selection.accountId !== swapAccount?.id
            ) {
                // The receive side survives an account switch on the same
                // network, as it does a new pay asset on the same account,
                // unless the swap couldn't pay the new account out on it.
                const nextAccount = accounts.find(
                    ({ id }) => id === selection.accountId,
                )
                const canKeepReceive =
                    toScopeKey(selection.scope) === toScopeKey(scope) &&
                    (!isCrossChain ||
                        (nextAccount !== undefined &&
                            canSwapCrossChain(nextAccount) &&
                            swapPayoutAddressOn(
                                nextAccount,
                                accounts,
                                receiveScope.chainId,
                            ) !== undefined))
                setAccountPair({
                    accountId: selection.accountId,
                    chainId: selection.scope.chainId,
                    fromAsset: selection.assetId,
                    ...(canKeepReceive && {
                        toAsset,
                        toAssetScope: isCrossChain ? receiveScope : null,
                    }),
                })
                return
            }
            if (toScopeKey(selection.scope) !== toScopeKey(scope)) {
                setSourceAsset(selection.scope.chainId, selection.assetId)
                return
            }
            // Re-picking the current asset must be a full no-op: clearing the
            // quotes without changing any quote input would strand the fetch
            // state as loading with nothing in flight.
            if (selection.assetId === fromAsset) return
            setFromAsset(selection.assetId)
            // The effect above also resets, but only after a paint; reset here
            // too so no frame shows the old amount against the new asset.
            resetAmounts()
        },
        [
            scope,
            toAsset,
            isCrossChain,
            receiveScope,
            swapAccount?.id,
            accounts,
            setAccountPair,
            setSourceAsset,
            fromAsset,
            setFromAsset,
            resetAmounts,
        ],
    )

    const handleOpenPayAssetSelection = useCallback(async () => {
        const selection = await requestBottomSheet<SwapAssetSelection>({
            contents: (
                <SwapAssetSelectionContent
                    scope={scope}
                    variant='from'
                    excludeAsset={{
                        chainId: receiveScope.chainId,
                        assetId: toAsset,
                    }}
                />
            ),
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        if (!selection) return
        applyPaySelection(selection)
    }, [
        requestBottomSheet,
        scope,
        toAsset,
        receiveScope.chainId,
        applyPaySelection,
    ])

    const handleOpenReceiveAssetSelection = useCallback(async () => {
        const selection = await requestBottomSheet<SwapAssetSelection>({
            contents: (
                <SwapAssetSelectionContent
                    scope={scope}
                    variant='to'
                    fromAssetId={fromAsset}
                    excludeAsset={{
                        chainId: scope.chainId,
                        assetId: fromAsset,
                    }}
                />
            ),
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        if (!selection) return
        if (selection.side === 'pay') {
            applyPaySelection(selection)
            return
        }
        if (
            selection.assetId === toAsset &&
            toScopeKey(selection.scope) === toScopeKey(receiveScope)
        )
            return
        setToAsset(selection.assetId, selection.scope)
        setReceiveAmount(null)
        setSelectedProviderName(null)
        resetQuotes()
    }, [
        requestBottomSheet,
        scope,
        fromAsset,
        setToAsset,
        toAsset,
        receiveScope,
        resetQuotes,
        applyPaySelection,
    ])

    const handleOpenProvider = useCallback(async () => {
        if (!canChooseProvider) return

        const result = await requestBottomSheet<SwapProviderResult>({
            contents: (
                <SwapProviderContent
                    scope={scope}
                    quotes={allQuotes}
                    selectedProviderName={selectedProviderName}
                />
            ),
            // PWSheetLayout owns the scroll view, so it needs a bounded size
            // (not 'auto'): when the sheet hugs its content the scroll view has
            // no height to scroll within and a long provider list would clip.
            // autoCreateContainer:false so the layout (not the sheet) owns the
            // scroll container.
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        // undefined means the sheet was dismissed; null means Auto was applied.
        if (result === undefined) return
        setSelectedProviderName(result)
    }, [
        canChooseProvider,
        requestBottomSheet,
        scope,
        allQuotes,
        selectedProviderName,
    ])

    const handleOpenConfirm = useCallback(async () => {
        if (!selectedQuote || isConfirmInFlightRef.current) return

        // A cancel or failure after the order left the form on a spent quote.
        if (isSwapQuoteOrdered(selectedQuote.quoteId)) {
            refreshQuotes()
            infoToast(
                t('swap.quote.refreshed_title'),
                t('swap.quote.refreshed_body'),
            )
            return
        }

        // Signing runs while this sheet is open; a Bluetooth Ledger in the
        // extension popup can't sign, and this lets its tab reopen the swap.
        if (
            selectedAddress &&
            payAmount &&
            (!isCrossChain || receivingAddress)
        ) {
            registerTabResumeIntent({
                flow: 'swap',
                chainId: scope.chainId,
                accountAddress: selectedAddress,
                assetInId: fromAsset ?? nativeAssetId,
                assetOutId: toAsset,
                ...(isCrossChain && receivingAddress
                    ? {
                          receive: {
                              scope: receiveScope,
                              accountAddress: receivingAddress,
                          },
                      }
                    : {}),
                payAmount: payAmount.toFixed(),
            })
        }
        swapFunnel.reviewed(selectedQuote)
        let result: Optional<SwapConfirmationResult>
        isConfirmInFlightRef.current = true
        setIsConfirming(true)
        try {
            result = await requestBottomSheet<SwapConfirmationResult>({
                contents: (
                    <SwapConfirmationContent
                        scope={scope}
                        quote={selectedQuote}
                        canChooseProvider={canChooseProvider}
                    />
                ),
                options: {
                    size: 'auto',
                    enablePanDownToClose: false,
                    enableCloseOnBackdropPress: false,
                    autoCreateContainer: false,
                },
            })
        } finally {
            clearTabResumeIntent()
            isConfirmInFlightRef.current = false
            setIsConfirming(false)
        }
        if (!result) swapFunnel.reviewClosed()
        if (!result || result.kind === 'cancelled') return
        if (result.kind === 'stale-quote') {
            // The quote outlived its TTL (e.g. the app sat offline between
            // quote and confirm). No swap executed — fetch a fresh rate and
            // ask the user to review and confirm again.
            if (result.isApprovalSent) {
                // Another provider's contract couldn't spend an approval
                // already sent, so Auto must not move off the one confirmed.
                setSelectedProviderName(selectedQuote.provider)
            }
            refreshQuotes()
            infoToast(
                t('swap.quote.refreshed_title'),
                result.isApprovalSent
                    ? t('swap.quote.refreshed_after_approval_body')
                    : t('swap.quote.refreshed_body'),
            )
            return
        }
        if (result.kind === 'error') {
            // A failure after submission leaves the swap in flight until the
            // chain settles it, so the amount stays as confirmed.
            isPercentageFillRef.current = false
            errorToast(
                result.title ?? t('swap.execution.error_title'),
                result.message,
            )
            if (result.isPartlySent) {
                invalidateAccountBalances()
                resetAmounts()
            }
            return
        }

        if (result.kind === 'pending-cosign') {
            // Shared-account swap: proposed, awaiting co-signer approval. Reset
            // the form and inform the user; balances change only once it
            // submits (handled later by the cosign resolver).
            successToast(
                t('swap.execution.pending_cosign_title'),
                t('swap.execution.pending_cosign_body'),
            )
            resetAmounts()
            return
        }

        invalidateAccountBalances()

        const fromUnit = selectedQuote.assetIn.unitName ?? ''
        const toUnit = selectedQuote.assetOut.unitName ?? ''

        // A cross-chain or deposit payout lands minutes later; the tracked list
        // follows it.
        const isCrossChainQuote = selectedQuote.routeKind === 'cross-chain'
        const isTracked = isCrossChainQuote || result.isPaidOutLater
        if (result.isUnconfirmed && !isTracked) {
            const title = t('send_funds.success.pending_title')
            const body = t('send_funds.success.pending_subtitle', {
                network: chainDisplayNameOf(scope.chainId) ?? scope.chainId,
            })
            infoToast(title, body)
            completeTabResume({ title, body })
            resetAmounts()
            return
        }
        let successTitle = t('swap.execution.success_title')
        if (isCrossChainQuote) {
            successTitle = t('swap.tracking.started')
        } else if (result.isPaidOutLater) {
            successTitle = t('swap.tracking.same_chain_started')
        }
        const successBody = isTracked
            ? t('swap.tracking.in_progress')
            : t('swap.execution.success_body', {
                  fromAsset: fromUnit,
                  toAsset: toUnit,
              })
        successToast(successTitle, successBody)
        completeTabResume({ title: successTitle, body: successBody })
        resetAmounts()
    }, [
        isCrossChain,
        receiveScope,
        receivingAddress,
        scope,
        selectedQuote,
        canChooseProvider,
        requestBottomSheet,
        invalidateAccountBalances,
        successToast,
        errorToast,
        infoToast,
        refreshQuotes,
        t,
        resetAmounts,
        selectedAddress,
        payAmount,
        fromAsset,
        nativeAssetId,
        toAsset,
    ])

    // The resumed swap's confirmation, on the tab's own fresh quote: the
    // popup's quote may have expired. Waits for the balance too, since
    // `canSwap` reads an unsettled balance as sufficient.
    useEffect(() => {
        if (!shouldReopenConfirmRef.current) return
        if (!canSwap || !isPayBalanceFetched) return
        shouldReopenConfirmRef.current = false
        void handleOpenConfirm()
    }, [canSwap, isPayBalanceFetched, handleOpenConfirm])

    const handleOpenConfig = useCallback(async () => {
        const result = await requestBottomSheet<SwapConfigurationResult>({
            contents: <SwapConfigurationContent />,
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        if (!result) return

        setSlippage(result.slippageTolerance)

        setIsLocalCurrencyInput(result.useLocalCurrency)

        if (result.balancePercentage !== null) {
            applyPercentageAmount(result.balancePercentage)
        }
    }, [
        requestBottomSheet,
        setSlippage,
        setIsLocalCurrencyInput,
        applyPercentageAmount,
    ])

    return {
        swapAccount: swapAccount ?? null,
        payAssetId: fromAsset,
        receiveAssetId: toAsset,
        receiveScope,
        flipUnavailableReason,
        isChainShown: isCrossChain || sourceChainIds.length > 1,
        enableNetworkNote: shouldEnableReceiveChain
            ? t('swap.form.enable_network_note', {
                  network:
                      chainDisplayNameOf(receiveScope.chainId) ??
                      receiveScope.chainId,
              })
            : null,
        payAmount,
        receiveAmount,
        payBalance: payAssetBalance?.amount ?? null,
        receiveBalance: receiveAssetBalance?.amount ?? null,
        isQuoteFetching,
        quoteFailure,
        selectedQuote,
        providerSelectionMode,
        canChooseProvider,
        canSwap,
        hasInsufficientBalance,
        isLocalCurrencyInput,
        handleRetryQuote: refreshQuotes,
        handlePayAmountChange,
        handleSwapDirection,
        handleMaxPress,
        canUseMinimum,
        isMinimumAboveSpendable,
        handleUseMinimum,
        handleOpenPayAssetSelection: () => void handleOpenPayAssetSelection(),
        handleOpenReceiveAssetSelection: () =>
            void handleOpenReceiveAssetSelection(),
        handleOpenConfig: () => void handleOpenConfig(),
        handleOpenProvider: () => void handleOpenProvider(),
        handleOpenConfirm: () => void handleOpenConfirm(),
    }
}
