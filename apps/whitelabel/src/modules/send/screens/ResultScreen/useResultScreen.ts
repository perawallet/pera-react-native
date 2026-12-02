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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useAccountBalancesInvalidator } from '@perawallet/wallet-core-accounts'
import { useSingleAssetDetailsQuery } from '@perawallet/wallet-core-assets'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    SubmissionError,
    UserRejectedSigningError,
    useSigningEvent,
    useSigningRequest,
} from '@perawallet/wallet-core-signing'
import {
    useTransactionSendFlow,
    type SendTransactionParams,
} from '@perawallet/wallet-core-transactions'
import { useSyncRefresh } from '@hooks/useSyncRefresh'
import type { MainStackParamList, SendStackParamList } from '@navigation/types'
import { SEND_FEE_PRESET } from '../../constants'
import { useSendScope } from '../../hooks/useSendScope'
import { useSendStore } from '../../hooks/useSendStore'
import {
    FEE_CHANGED_COPY,
    sendErrorCopyOf,
    type SendErrorCopy,
} from '../../utils/sendErrorCopy'

export type SendResultStatus = 'processing' | 'success' | 'failed' | 'unknown'

export type UseResultScreenResult = {
    status: SendResultStatus
    txId: Nullable<string>
    error: Nullable<SendErrorCopy>
    /** False once the send may have landed: Confirm again could send it twice. */
    canRetry: boolean
    retry: () => void
    viewTransaction: () => void
    done: () => void
}

const LEAVE_ACTIONS = new Set(['GO_BACK', 'POP', 'POP_TO_TOP'])

export const useResultScreen = (): UseResultScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { asset, scope, account, senderAddress } = useSendScope()
    const origin = useSendStore(state => state.origin)
    const recipient = useSendStore(state => state.recipient)
    const amount = useSendStore(state => state.amount)
    const confirmedMaxFee = useSendStore(state => state.confirmedMaxFee)
    // Review gates Confirm on this query, so it is cached on the first render.
    const { data: peraAsset } = useSingleAssetDetailsQuery(
        asset?.assetId ?? '',
        scope,
    )
    const { invalidate: invalidateAccountBalances } =
        useAccountBalancesInvalidator()
    // History reads synced rows, so "View transaction" finds this send only
    // once the sender has been synced again.
    const senderAddresses = useMemo(
        () => (senderAddress ? [senderAddress] : []),
        [senderAddress],
    )
    const { refresh: refreshSender } = useSyncRefresh({
        addresses: senderAddresses,
        scope,
    })
    const { execute } = useTransactionSendFlow(scope)
    const { rejectRequest } = useSigningRequest()

    const [status, setStatus] = useState<SendResultStatus>('processing')
    const [txId, setTxId] = useState<Nullable<string>>(null)
    const [error, setError] = useState<Nullable<SendErrorCopy>>(null)
    const isLeavingRef = useRef(false)
    const hasExecutedRef = useRef(false)
    const isFeeReviewDeclinedRef = useRef(false)

    // This app has no fee-review sheet, so a build whose fee rose past the
    // confirmed one would wait for an approval nothing can give. Decline it and
    // send the user back to Review, which re-prices.
    useSigningEvent(
        event =>
            event.type === 'awaiting-user' &&
            event.request.sourceType === 'local-fee-review',
        event => {
            if (event.type !== 'awaiting-user') return
            isFeeReviewDeclinedRef.current = true
            rejectRequest(event.request)
        },
    )

    // Only this screen's own buttons leave it: going back to Review after a
    // send that may have landed puts a second send one tap away.
    useEffect(
        () =>
            navigation.addListener('beforeRemove', event => {
                if (isLeavingRef.current) return
                if (LEAVE_ACTIONS.has(event.data.action.type)) {
                    event.preventDefault()
                }
            }),
        [navigation],
    )

    const leave = useCallback((go: () => void) => {
        isLeavingRef.current = true
        go()
    }, [])

    useEffect(() => {
        // Refs survive a StrictMode remount, so the second mount bails too.
        if (hasExecutedRef.current) return
        hasExecutedRef.current = true

        const params: SendTransactionParams = {
            sendMode: 'normal',
            sender: account ?? undefined,
            receiver: recipient ?? undefined,
            asset: peraAsset,
            amount,
            isCloseAccount: false,
            feePreset: SEND_FEE_PRESET,
            maxFee: confirmedMaxFee,
        }

        execute({ params })
            .then(id => {
                invalidateAccountBalances()
                refreshSender()
                setTxId(id)
                setStatus('success')
            })
            .catch((caught: unknown) => {
                if (isFeeReviewDeclinedRef.current) {
                    setError(FEE_CHANGED_COPY)
                    setStatus('failed')
                    return
                }
                if (caught instanceof UserRejectedSigningError) {
                    leave(navigation.goBack)
                    return
                }
                setError(sendErrorCopyOf(caught))
                // No node answered: the send may still land, and Confirm would send it twice.
                // Any other unknown outcome keeps the notice and the way back to Confirm.
                const isUnanswered =
                    caught instanceof SubmissionError &&
                    caught.classification === 'unknown-outcome' &&
                    caught.isUnanswered
                setStatus(isUnanswered ? 'unknown' : 'failed')
            })
        // Mount-only: this effect must submit exactly once. Do not add
        // anything to this array — a re-run means a duplicate send.
        // oxlint-disable-next-line react/exhaustive-deps
    }, [])

    const parent =
        navigation.getParent<NativeStackNavigationProp<MainStackParamList>>()

    const retry = useCallback(() => {
        if (status === 'failed') leave(navigation.goBack)
    }, [status, leave, navigation])

    const viewTransaction = useCallback(() => {
        if (!txId) return
        leave(() =>
            parent?.replace('TransactionDetail', {
                chainId: scope.chainId,
                txId,
            }),
        )
    }, [txId, leave, parent, scope.chainId])

    // Back to the screen the flow started on, whose activity shows this send:
    // after an unanswered submission that history is the only place to look.
    const done = useCallback(() => {
        leave(() => {
            if (origin === 'asset' && asset) {
                parent?.popTo('AssetDetail', {
                    assetId: asset.assetId,
                    chainId: asset.chainId,
                })
            } else {
                parent?.popTo('Home')
            }
        })
    }, [leave, parent, origin, asset])

    return {
        status,
        txId,
        error,
        canRetry: status === 'failed',
        retry,
        viewTransaction,
        done,
    }
}
