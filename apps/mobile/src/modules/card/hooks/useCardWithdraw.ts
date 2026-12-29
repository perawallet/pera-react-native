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

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Decimal } from 'decimal.js'
import {
    assertEscrowCardOnScope,
    getCardSettlementAssetId,
    useCardPendingWithdrawalQuery,
    useCardStore,
    useEscrowWithdrawal,
    useSubmitAndConfirmMutation,
    type PendingWithdrawal,
} from '@perawallet/wallet-core-card'
import {
    addressOn,
    getOnChainAccountStateQueryKey,
    invalidateAccountQueriesForAddresses,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import {
    subscribeToSubmissionLedger,
    useMinimumFeeCalculator,
} from '@perawallet/wallet-core-signing'
import {
    assertOnline,
    toError,
    type Nullable,
    baseUnitsToDisplayUnits,
    displayUnitsToBaseUnits,
} from '@perawallet/wallet-core-shared'
import { useQueryClient } from '@tanstack/react-query'
import {
    i18nKey,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import { useLanguage } from '@hooks/useLanguage'
import { useCardScope } from './useCardScope'
import { USDC_FALLBACK_DECIMALS } from '../utils/usdc'
import { CardEscrowUnavailableError } from './useCardManualDeposit'
import { useCardOwnerAccount } from './useCardOwnerAccount'

// The contract compares against the block timestamp, which trails wall-clock
// time by a few seconds, and the completing call itself lands a block later.
const READY_BUFFER_SECONDS = 5

const ZERO = new Decimal(0)

const SOURCES = {
    request: {
        name: 'card-withdraw-request',
        descriptionKey: i18nKey(
            'peraCard.signing.withdraw_request_source_description',
        ),
    },
    complete: {
        name: 'card-withdraw',
        descriptionKey: i18nKey('peraCard.signing.withdraw_source_description'),
    },
    cancel: {
        name: 'card-withdraw-cancel',
        descriptionKey: i18nKey(
            'peraCard.signing.withdraw_cancel_source_description',
        ),
    },
} as const

export type UseCardWithdrawResult = {
    pending: Nullable<PendingWithdrawal>
    /** Pending amount in display units, zero when nothing is pending. */
    pendingAmount: Decimal
    /** Whole seconds until the pending request can be completed, 0 once it can. */
    secondsUntilReady: number
    isReady: boolean
    isPendingLoading: boolean
    /** Not read, so `pending: null` doesn't mean there is none. */
    isPendingUnavailable: boolean
    refetchPending: () => void
    /** Starts the timelock for `amount` (display units). */
    request: (amount: Decimal) => Promise<void>
    /** Releases the pending request to the card owner. */
    complete: () => Promise<void>
    cancel: () => Promise<void>
    isRequesting: boolean
    isCompleting: boolean
    isCancelling: boolean
}

/**
 * Withdrawing from the card is a timelocked pair of contract calls signed by
 * the card owner: `withdrawalRequest` stamps a box with the block time, and
 * `withdraw` releases the funds once `withdrawal_wait_time` has passed. Baanx
 * has no part in it, and there is one pending request per card at a time.
 */
export const useCardWithdraw = (): UseCardWithdrawResult => {
    const { t } = useLanguage()
    const scope = useCardScope()
    const queryClient = useQueryClient()
    const { mutateAsync: submit } = useSubmitAndConfirmMutation(scope)
    const { assignFeeToGroup } = useMinimumFeeCalculator(scope.chainId)
    const { buildRequest, buildWithdraw, buildCancel } =
        useEscrowWithdrawal(scope)
    const {
        pending,
        waitTimeSeconds,
        isLoading: isPendingLoading,
        isUnavailable: isPendingUnavailable,
        refetch: refetchPending,
        invalidate: invalidatePending,
    } = useCardPendingWithdrawalQuery(scope)
    const owner = useCardOwnerAccount()
    const escrowCardAddress = useCardStore(state => state.escrowCardAddress)

    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])
    const { data: assets } = useAssetsQuery(
        scope,
        usdcAssetId ? [usdcAssetId] : [],
    )
    const decimals =
        (usdcAssetId === null
            ? undefined
            : assets.get(usdcAssetId)?.decimals) ?? USDC_FALLBACK_DECIMALS

    const pendingAmount = useMemo(
        () =>
            pending === null
                ? ZERO
                : baseUnitsToDisplayUnits(pending.amount, decimals),
        [pending, decimals],
    )

    const readyAtMs =
        pending !== null && waitTimeSeconds !== null
            ? (pending.createdAt + waitTimeSeconds + READY_BUFFER_SECONDS) *
              1000
            : null

    const [now, setNow] = useState(() => Date.now())
    const isWaiting = readyAtMs !== null && now < readyAtMs
    useEffect(() => {
        if (!isWaiting) return
        setNow(Date.now())
        const interval = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(interval)
    }, [isWaiting, readyAtMs])

    const secondsUntilReady =
        readyAtMs === null
            ? 0
            : Math.max(0, Math.ceil((readyAtMs - now) / 1000))
    const isReady = readyAtMs !== null && secondsUntilReady === 0

    // An unconfirmed transaction can land after the hook gave up on it.
    useEffect(
        () =>
            subscribeToSubmissionLedger(() => {
                void invalidatePending()
                if (escrowCardAddress === null) return
                void queryClient.invalidateQueries({
                    queryKey: getOnChainAccountStateQueryKey(
                        escrowCardAddress,
                        scope,
                    ),
                })
            }),
        [invalidatePending, escrowCardAddress, queryClient, scope],
    )

    const [isRequesting, setIsRequesting] = useState(false)
    const [isCompleting, setIsCompleting] = useState(false)
    const [isCancelling, setIsCancelling] = useState(false)

    const requireCard = useCallback(() => {
        assertEscrowCardOnScope(scope)
        const ownerAddress =
            owner === null ? undefined : addressOn(owner, scope)
        if (ownerAddress === undefined || escrowCardAddress === null) {
            throw new CardEscrowUnavailableError()
        }
        return { ownerAddress, escrowCardAddress }
    }, [owner, escrowCardAddress, scope])

    const withFees = useCallback(
        async (build: () => Promise<UnsignedTransaction[]>) => {
            assertOnline()
            const { transactions } = await assignFeeToGroup({
                transactions: await build(),
            })
            return transactions
        },
        [assignFeeToGroup],
    )

    const request = useCallback<UseCardWithdrawResult['request']>(
        async amount => {
            const card = requireCard()
            setIsRequesting(true)
            try {
                const baseUnits = BigInt(
                    displayUnitsToBaseUnits(amount, decimals).toFixed(0),
                )
                await submit({
                    sender: card.ownerAddress,
                    action: 'withdraw-request',
                    amount: baseUnits,
                    buildTransactions: () =>
                        withFees(() =>
                            buildRequest({
                                sender: card.ownerAddress,
                                cardAddress: card.escrowCardAddress,
                                amount: baseUnits,
                            }),
                        ),
                    source: {
                        name: SOURCES.request.name,
                        description: t(SOURCES.request.descriptionKey),
                    },
                })
            } catch (error) {
                throw toError(error)
            } finally {
                await invalidatePending()
                setIsRequesting(false)
            }
        },
        [
            requireCard,
            buildRequest,
            decimals,
            withFees,
            submit,
            invalidatePending,
            t,
        ],
    )

    const complete = useCallback<
        UseCardWithdrawResult['complete']
    >(async () => {
        const card = requireCard()
        if (pending === null) throw new CardEscrowUnavailableError()
        setIsCompleting(true)
        try {
            try {
                await submit({
                    sender: card.ownerAddress,
                    action: 'withdraw-complete',
                    amount: pending.amount,
                    buildTransactions: () =>
                        withFees(() =>
                            buildWithdraw({
                                sender: card.ownerAddress,
                                cardAddress: card.escrowCardAddress,
                                amount: pending.amount,
                            }),
                        ),
                    source: {
                        name: SOURCES.complete.name,
                        description: t(SOURCES.complete.descriptionKey),
                    },
                })
            } finally {
                await Promise.all([
                    invalidatePending(),
                    queryClient.invalidateQueries({
                        queryKey: getOnChainAccountStateQueryKey(
                            card.escrowCardAddress,
                            scope,
                        ),
                    }),
                ])
                invalidateAccountQueriesForAddresses(queryClient, [
                    card.ownerAddress,
                ])
            }
        } catch (error) {
            throw toError(error)
        } finally {
            setIsCompleting(false)
        }
    }, [
        requireCard,
        pending,
        buildWithdraw,
        withFees,
        submit,
        invalidatePending,
        queryClient,
        scope,
        t,
    ])

    const cancel = useCallback<UseCardWithdrawResult['cancel']>(async () => {
        const card = requireCard()
        setIsCancelling(true)
        try {
            await submit({
                sender: card.ownerAddress,
                action: 'withdraw-cancel',
                buildTransactions: () =>
                    withFees(() =>
                        buildCancel({
                            sender: card.ownerAddress,
                            cardAddress: card.escrowCardAddress,
                        }),
                    ),
                source: {
                    name: SOURCES.cancel.name,
                    description: t(SOURCES.cancel.descriptionKey),
                },
            })
        } catch (error) {
            throw toError(error)
        } finally {
            await invalidatePending()
            setIsCancelling(false)
        }
    }, [requireCard, buildCancel, withFees, submit, invalidatePending, t])

    return {
        pending,
        pendingAmount,
        secondsUntilReady,
        isReady,
        isPendingLoading,
        isPendingUnavailable,
        refetchPending,
        request,
        complete,
        cancel,
        isRequesting,
        isCompleting,
        isCancelling,
    }
}
