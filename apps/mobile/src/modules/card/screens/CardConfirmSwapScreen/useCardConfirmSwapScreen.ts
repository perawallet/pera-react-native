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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Decimal } from 'decimal.js'
import {
    useFocusEffect,
    useNavigation,
    useRoute,
    type RouteProp,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    useAccountBalancesInvalidator,
    chainAccountOf,
} from '@perawallet/wallet-core-accounts'
import {
    formatAssetAmount,
    useAssetsQuery,
    type DisplayableAsset,
} from '@perawallet/wallet-core-assets'
import {
    assertEscrowCardOnScope,
    getCardSettlementAssetId,
    isCardConfirmationPending,
    isCardOutcomeUnknown,
    useCardUsdcCreditQuery,
} from '@perawallet/wallet-core-card'
import { watchConsent } from '@perawallet/wallet-core-device'
import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    swapFunnel,
    swapRate,
    type PriceImpactWarning,
} from '@perawallet/wallet-core-swaps'
import {
    logger,
    type Maybe,
    type Nullable,
    baseUnitsToDisplayUnits,
} from '@perawallet/wallet-core-shared'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import { useSingleFlight } from '@hooks/useSingleFlight'
import {
    formatSwapFee,
    usePriceImpactAcknowledgement,
    type SwapQuoteErrorProps,
    staleQuoteBodyKey,
} from '@modules/swap'
import { cardFunnel } from '../../utils/cardFunnel'
import { useCardScope } from '../../hooks/useCardScope'
import {
    useCardErrorToast,
    useCardFundingAccount,
    useCardManualDeposit,
} from '../../hooks'
import type { CardStepStatus } from '../../components/CardStepRow'
import {
    EMPTY_VALUE,
    toExactAmountText,
    USDC_DISPLAY_PRECISION,
} from '../../utils/usdc'
import type { PeraCardFlowParamList } from '../../routes/types'
import { useCardAddFundsSwap } from '../CardAddFundsScreen/useCardAddFundsSwap'

/**
 * `swapping` covers the swap itself, `depositing` the wait for the USDC to
 * land plus the transfer onto the card. `deposit-failed` means the swap went
 * through and the USDC sits in the linked account, so only the deposit is
 * offered again. `deposit-unconfirmed` means the deposit was sent and may
 * still land, so only a check on it is offered.
 */
export type CardConfirmSwapStep =
    | 'idle'
    | 'swapping'
    | 'depositing'
    | 'deposit-failed'
    | 'deposit-unconfirmed'

export type CardConfirmSwapStepId = 'swap' | 'deposit'
export type CardConfirmSwapStepRowModel = {
    id: CardConfirmSwapStepId
    stepNumber: number
    status: CardStepStatus
    /** The step's work is in flight; the row shows a spinner. */
    isBusy: boolean
}

const STEP_ROWS: Record<CardConfirmSwapStep, CardConfirmSwapStepRowModel[]> = {
    idle: [
        { id: 'swap', stepNumber: 1, status: 'pending', isBusy: false },
        { id: 'deposit', stepNumber: 2, status: 'pending', isBusy: false },
    ],
    swapping: [
        { id: 'swap', stepNumber: 1, status: 'active', isBusy: true },
        { id: 'deposit', stepNumber: 2, status: 'pending', isBusy: false },
    ],
    depositing: [
        { id: 'swap', stepNumber: 1, status: 'done', isBusy: false },
        { id: 'deposit', stepNumber: 2, status: 'active', isBusy: true },
    ],
    'deposit-failed': [
        { id: 'swap', stepNumber: 1, status: 'done', isBusy: false },
        { id: 'deposit', stepNumber: 2, status: 'failed', isBusy: false },
    ],
    'deposit-unconfirmed': [
        { id: 'swap', stepNumber: 1, status: 'done', isBusy: false },
        { id: 'deposit', stepNumber: 2, status: 'active', isBusy: false },
    ],
}

type DepositRetryCopy = { noteKey: I18nKey; retryButtonKey: I18nKey }

const DEPOSIT_FAILED_COPY: DepositRetryCopy = {
    noteKey: i18nKey('peraCard.add_funds.swap_deposit_failed_body'),
    retryButtonKey: i18nKey('peraCard.add_funds.swap_deposit_retry_button'),
}

const retryCopyFor = (error: unknown): DepositRetryCopy => {
    if (!isCardOutcomeUnknown(error)) return DEPOSIT_FAILED_COPY
    return {
        noteKey: isCardConfirmationPending(error)
            ? i18nKey('peraCard.confirmation_pending.body')
            : i18nKey('errors.submission.unknown_outcome.body'),
        // Without an id there is nothing to check, so the tap sends again.
        retryButtonKey:
            error.txIds.length > 0
                ? i18nKey('peraCard.confirmation_pending.check_button')
                : DEPOSIT_FAILED_COPY.retryButtonKey,
    }
}

type UseCardConfirmSwapScreenResult = {
    /** The chain the card settles on; both assets' chain. */
    chainId: ChainId
    step: CardConfirmSwapStep
    steps: CardConfirmSwapStepRowModel[]
    /** Explains the current step under the step rows. */
    noteKey: I18nKey
    retryButtonKey: I18nKey
    handleRetryDeposit: () => void
    sourceAsset: Maybe<DisplayableAsset>
    usdcAsset: Maybe<DisplayableAsset>
    payDisplay: string
    receiveDisplay: string
    priceDisplay: string
    slippageDisplay: string
    priceImpactDisplay: string
    /** Null when the quote needs no extra confirmation. */
    priceImpactWarning: Nullable<PriceImpactWarning>
    isPriceImpactAcknowledged: boolean
    togglePriceImpactAcknowledgement: () => void
    minimumReceivedDisplay: string
    exchangeFeeDisplay: string
    peraFeeDisplay: string
    providerFeeDisplay: Nullable<string>
    /** True while the (re-fetched) quote is still loading. */
    isQuoteLoading: boolean
    /** Why there is no quote to confirm. */
    quoteError: Nullable<SwapQuoteErrorProps>
    isConfirmDisabled: boolean
    isConfirming: boolean
    handleConfirm: () => void
}

export const useCardConfirmSwapScreen = (): UseCardConfirmSwapScreenResult => {
    const scope = useCardScope()
    const { params } =
        useRoute<RouteProp<PeraCardFlowParamList, 'CardConfirmSwap'>>()
    const navigation =
        useNavigation<NativeStackNavigationProp<PeraCardFlowParamList>>()
    const { t } = useLanguage()
    const { successToast, errorToast, infoToast } = useToast()
    const { playSuccess } = useTransactionOutcomeHaptics()
    const { invalidate: invalidateBalances } = useAccountBalancesInvalidator()
    const { deposit } = useCardManualDeposit()
    const { readUsdcBalance, waitForUsdcCredit } = useCardUsdcCreditQuery(scope)
    const showDepositError = useCardErrorToast({
        titleKey: i18nKey('peraCard.add_funds.swap_deposit_failed_title'),
        bodyKey: i18nKey('peraCard.add_funds.swap_deposit_failed_body'),
        shouldUseBackendMessage: false,
    })
    const showSwapError = useCardErrorToast({
        titleKey: i18nKey('peraCard.add_funds.swap_error_title'),
        bodyKey: i18nKey('peraCard.account.error_body'),
        shouldUseBackendMessage: false,
    })
    const [step, setStep] = useState<CardConfirmSwapStep>('idle')
    const [retryCopy, setRetryCopy] = useState(DEPOSIT_FAILED_COPY)
    // The USDC balance before the swap and the amount it credited; kept in
    // refs so a retry after a failed deposit reuses them.
    const balanceBeforeRef = useRef<Nullable<bigint>>(null)
    const creditedRef = useRef<Nullable<bigint>>(null)

    // Same account the Add Funds screen swaps from: the one linked to the card.
    const account = useCardFundingAccount()
    const accountAddress = account
        ? chainAccountOf(account, scope.chainId)?.address
        : undefined

    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])
    const assetIds = useMemo(
        () => [usdcAssetId, params.sourceAssetId].filter(id => id !== null),
        [usdcAssetId, params.sourceAssetId],
    )
    const { data: assets } = useAssetsQuery(scope, assetIds)
    const usdcAsset = useMemo(
        () => (usdcAssetId === null ? undefined : assets.get(usdcAssetId)),
        [assets, usdcAssetId],
    )
    const sourceAsset = useMemo(
        () => assets.get(params.sourceAssetId),
        [assets, params.sourceAssetId],
    )
    const sourceDecimals = sourceAsset?.decimals ?? 6
    const usdcDecimals = usdcAsset?.decimals ?? 6
    const sourceUnit = sourceAsset?.unitName ?? ''
    const usdcUnit = usdcAsset?.unitName ?? 'USDC'

    const amountDecimal = useMemo(
        () => new Decimal(params.amount),
        [params.amount],
    )

    // Re-quote at confirm time so we sign the freshest rate (no need to pass the
    // non-serializable quote through navigation).
    const {
        quote,
        isQuoteFetching,
        quoteError,
        isSwapping,
        executeSwap,
        refreshQuote,
    } = useCardAddFundsSwap({
        account,
        sourceAssetId: params.sourceAssetId,
        sourceDecimals,
        usdcAssetId: usdcAssetId ?? '',
        usdcDecimals,
        amount: amountDecimal,
        // No known USDC id on this network — nothing to swap into. In
        // practice this screen is unreachable in that case (Add Funds
        // never offers the swap), but the type still admits it.
        enabled: usdcAssetId !== null,
    })

    const {
        warning: priceImpactWarning,
        isAcknowledged: isPriceImpactAcknowledged,
        isConfirmAllowed,
        toggle: togglePriceImpactAcknowledgement,
    } = usePriceImpactAcknowledgement(quote)

    // The swap earns the same fee here as on the Swap tab, so it reports the
    // same steps; the quote is on screen as soon as it arrives.
    useFocusEffect(
        useCallback(() => {
            swapFunnel.open('card_add_funds', scope.chainId)
            return swapFunnel.leave
        }, [scope.chainId]),
    )
    const hasReviewedRef = useRef(false)
    useEffect(() => {
        if (!quote || hasReviewedRef.current) return
        hasReviewedRef.current = true
        swapFunnel.reviewed(quote)
    }, [quote])

    const payDisplay = useMemo(() => {
        if (!quote?.amountIn) return EMPTY_VALUE
        return formatAssetAmount(quote.amountIn, {
            decimals: sourceDecimals,
            unitName: sourceUnit,
        })
    }, [quote?.amountIn, sourceDecimals, sourceUnit])

    // Same rounding as the Add Funds screen; the exact figure sits in the
    // swap details below.
    const receiveDisplay = useMemo(() => {
        if (!quote?.amountOut) return EMPTY_VALUE
        const usdcOut = baseUnitsToDisplayUnits(quote.amountOut, usdcDecimals)
        return `${usdcOut.toFixed(USDC_DISPLAY_PRECISION)} ${usdcUnit}`
    }, [quote?.amountOut, usdcDecimals, usdcUnit])

    const priceDisplay = useMemo(() => {
        const price = quote ? swapRate(quote) : null
        if (!price) return EMPTY_VALUE
        return `${price.toDecimalPlaces(usdcDecimals).toString()} ${usdcUnit} per ${sourceUnit}`
    }, [quote, usdcDecimals, usdcUnit, sourceUnit])

    const slippageDisplay = useMemo(
        () =>
            quote?.request.slippage
                ? `${quote.request.slippage}%`
                : EMPTY_VALUE,
        [quote?.request.slippage],
    )

    const priceImpactDisplay = useMemo(
        () =>
            quote?.priceImpact
                ? `${quote.priceImpact.toDecimalPlaces(2).toString()}%`
                : EMPTY_VALUE,
        [quote?.priceImpact],
    )

    const minimumReceivedDisplay = useMemo(() => {
        if (!quote?.minimumAmountOut) return EMPTY_VALUE
        return formatAssetAmount(quote.minimumAmountOut, {
            decimals: usdcDecimals,
            unitName: usdcUnit,
        })
    }, [quote?.minimumAmountOut, usdcDecimals, usdcUnit])

    const exchangeFeeDisplay = useMemo(
        () => (quote && formatSwapFee(quote, 'network')) ?? EMPTY_VALUE,
        [quote],
    )

    const peraFeeDisplay = useMemo(
        () => (quote && formatSwapFee(quote, 'pera')) ?? EMPTY_VALUE,
        [quote],
    )

    const providerFeeDisplay = useMemo(
        () => (quote ? formatSwapFee(quote, 'provider') : null),
        [quote],
    )

    // Whether the deposit under way still has the consent it began with.
    const hasConsentHeldRef = useRef(watchConsent())
    // Moves the swapped USDC onto the card. The swap pays the linked account,
    // so wait for the credit to show on chain and deposit exactly that.
    const depositCredit = useCallback(async () => {
        if (!account || !accountAddress) return
        setStep('depositing')
        try {
            const credited =
                creditedRef.current ??
                (await waitForUsdcCredit({
                    address: accountAddress,
                    before: balanceBeforeRef.current ?? 0n,
                    minimum: quote?.minimumAmountOut
                        ? BigInt(quote.minimumAmountOut.toFixed(0))
                        : 0n,
                }))
            creditedRef.current = credited
            const amount = baseUnitsToDisplayUnits(credited, usdcDecimals)
            await deposit({ account, amount })
            if (hasConsentHeldRef.current()) cardFunnel.depositCompleted('swap')
            playSuccess()
            successToast(
                t('peraCard.add_funds.deposit_success_title'),
                t('peraCard.add_funds.swap_deposit_success_body', {
                    amount: toExactAmountText(amount),
                }),
            )
            invalidateBalances()
            setStep('idle')
            // Add Funds and this screen sit on top of the card screen; the
            // funds are on the card now, so land the user back there.
            navigation.pop(2)
        } catch (error) {
            if (hasConsentHeldRef.current())
                cardFunnel.depositFailed('swap', error)
            // The swap already went through: leave the user on a screen that
            // says so and offers the deposit alone. A declined signing review
            // is a normal action and gets no toast.
            setRetryCopy(retryCopyFor(error))
            setStep(
                isCardOutcomeUnknown(error)
                    ? 'deposit-unconfirmed'
                    : 'deposit-failed',
            )
            if (error instanceof UserRejectedSigningError) return
            logger.error('Card deposit after swap failed', { error })
            await showDepositError(error)
        }
    }, [
        account,
        accountAddress,
        quote,
        usdcDecimals,
        waitForUsdcCredit,
        deposit,
        successToast,
        t,
        invalidateBalances,
        navigation,
        showDepositError,
        playSuccess,
    ])

    // Shared by confirm and retry, so neither can start over the other.
    const { run: runOnce } = useSingleFlight()

    const handleRetryDeposit = useCallback(() => {
        void runOnce(() => {
            hasConsentHeldRef.current = watchConsent()
            return depositCredit()
        })
    }, [runOnce, depositCredit])

    const handleConfirm = useCallback(() => {
        if (!isConfirmAllowed) return
        const run = async () => {
            setStep('swapping')
            try {
                // Checked before the swap: USDC bought for a card on another
                // network couldn't be deposited.
                assertEscrowCardOnScope(scope)
                if (accountAddress) {
                    balanceBeforeRef.current =
                        await readUsdcBalance(accountAddress)
                }
            } catch (error) {
                setStep('idle')
                logger.error('Card swap could not start', { error })
                await showSwapError(error)
                return
            }
            creditedRef.current = null
            hasConsentHeldRef.current = watchConsent()
            const outcome = await executeSwap()
            if (outcome.kind === 'success') {
                await depositCredit()
                return
            }
            setStep('idle')
            if (outcome.kind === 'pending-cosign') {
                // Shared-account swap proposed; co-signer must approve before it
                // submits. Inform the user and leave the screen.
                successToast(
                    t('swap.execution.pending_cosign_title'),
                    t('swap.execution.pending_cosign_body'),
                )
                navigation.goBack()
            } else if (outcome.kind === 'stale-quote') {
                // Quotes are fetched once and expire after a minute, so a
                // slow read of this screen lands here. Fetch a fresh rate
                // and have the user confirm it.
                refreshQuote()
                infoToast(
                    t('swap.quote.refreshed_title'),
                    t(staleQuoteBodyKey(outcome)),
                )
            } else if (outcome.kind === 'verifying') {
                // Nothing was signed or broadcast — say so rather than leaving
                // the Confirm tap looking like a no-op.
                infoToast(
                    t('swap.execution.verifying_previous_title'),
                    t('swap.execution.verifying_previous_body'),
                )
            } else if (outcome.kind === 'error') {
                errorToast(
                    outcome.title ?? t('peraCard.add_funds.swap_error_title'),
                    outcome.message || t('peraCard.account.error_body'),
                )
                if (outcome.isPartlySent) {
                    // Add Funds still holds the amount; skip past it so the
                    // part already sent can't be swapped again.
                    invalidateBalances()
                    navigation.pop(2)
                }
            }
        }
        void runOnce(run)
    }, [
        runOnce,
        isConfirmAllowed,
        scope,
        accountAddress,
        readUsdcBalance,
        executeSwap,
        refreshQuote,
        depositCredit,
        showSwapError,
        successToast,
        errorToast,
        infoToast,
        t,
        invalidateBalances,
        navigation,
    ])

    const isBusy = isSwapping || step === 'swapping' || step === 'depositing'

    return {
        chainId: scope.chainId,
        sourceAsset,
        usdcAsset,
        payDisplay,
        receiveDisplay,
        priceDisplay,
        slippageDisplay,
        priceImpactDisplay,
        priceImpactWarning,
        isPriceImpactAcknowledged,
        togglePriceImpactAcknowledgement,
        minimumReceivedDisplay,
        exchangeFeeDisplay,
        peraFeeDisplay,
        providerFeeDisplay,
        isQuoteLoading: isQuoteFetching && !quote,
        quoteError,
        isConfirmDisabled:
            !quote || isQuoteFetching || isBusy || !isConfirmAllowed,
        isConfirming: isBusy,
        step,
        steps: STEP_ROWS[step],
        noteKey:
            step === 'deposit-failed' || step === 'deposit-unconfirmed'
                ? retryCopy.noteKey
                : i18nKey('peraCard.add_funds.confirm_note'),
        retryButtonKey: retryCopy.retryButtonKey,
        handleConfirm,
        handleRetryDeposit,
    }
}
