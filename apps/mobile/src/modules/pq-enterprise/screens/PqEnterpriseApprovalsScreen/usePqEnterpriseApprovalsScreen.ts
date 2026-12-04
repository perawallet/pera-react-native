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
import { useRoute, type RouteProp } from '@react-navigation/native'
import {
    isPqEnterpriseAccount,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import {
    useDecidePqeApprovalMutation,
    usePqeActivityQuery,
    useSubmitPqeTransactionMutation,
    type PqeDecision,
    type PqePendingTransfer,
    type PqeTransaction,
} from '@perawallet/wallet-core-pq-enterprise'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useErrorToast } from '@hooks/useErrorToast'
import { useRequirePinVerification } from '@modules/security'
import type { PqEnterpriseStackParamList } from '../../routes/types'

export type UsePqEnterpriseApprovalsScreenResult = {
    pending: PqePendingTransfer[]
    /** The rest of the wallet's transfers, newest first; a pending one is in `pending` alone. */
    transfers: PqeTransaction[]
    isLoading: boolean
    isEmpty: boolean
    busyId?: string
    handleDecide: (
        pendingTransfer: PqePendingTransfer,
        value: PqeDecision,
    ) => Promise<void>
    handleSubmit: (transactionId: string) => Promise<void>
}

export const usePqEnterpriseApprovalsScreen =
    (): UsePqEnterpriseApprovalsScreenResult => {
        const { params } =
            useRoute<
                RouteProp<PqEnterpriseStackParamList, 'PqEnterpriseApprovals'>
            >()
        const { showError } = useErrorToast()
        const { requirePinVerification } = useRequirePinVerification()
        const account = useAllAccounts().find(
            item => item.id === params.accountId,
        )
        const walletId =
            account && isPqEnterpriseAccount(account)
                ? account.custody.walletId
                : undefined
        const { pending, transfers, isLoading } = usePqeActivityQuery(walletId)
        const settled = useMemo(() => {
            const pendingIds = new Set(
                pending.map(({ transaction }) => transaction.id),
            )
            return transfers.filter(transfer => !pendingIds.has(transfer.id))
        }, [pending, transfers])
        const decide = useDecidePqeApprovalMutation()
        const submit = useSubmitPqeTransactionMutation()

        // Every passkey assertion claims user verification, so each one is behind the PIN.
        const runVerified = useCallback(
            async (run: () => Promise<unknown>) => {
                if (!(await requirePinVerification())) return
                try {
                    await run()
                } catch (caught) {
                    showError(caught)
                }
            },
            [requirePinVerification, showError],
        )

        const handleDecide = useCallback(
            (
                { approval, transaction }: PqePendingTransfer,
                value: PqeDecision,
            ) =>
                runVerified(() =>
                    decide.mutateAsync({
                        approvalId: approval.id,
                        transactionId: transaction.id,
                        value,
                    }),
                ),
            [runVerified, decide],
        )
        const handleSubmit = useCallback(
            (transactionId: string) =>
                runVerified(() => submit.mutateAsync(transactionId)),
            [runVerified, submit],
        )

        let busyId: Optional<string>
        if (decide.isPending) busyId = decide.variables.approvalId
        else if (submit.isPending) busyId = submit.variables

        return {
            pending,
            transfers: settled,
            isLoading,
            isEmpty: !isLoading && transfers.length === 0,
            busyId,
            handleDecide,
            handleSubmit,
        }
    }
