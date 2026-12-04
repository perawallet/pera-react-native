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

import { useCallback } from 'react'
import {
    useCreatePqeWalletMutation,
    useDecidePqeApprovalMutation,
    useDisconnectPqe,
    usePqeActivityQuery,
    usePqeStore,
    usePqeWalletsQuery,
    useSubmitPqeTransactionMutation,
    type PqeApproval,
    type PqeDecision,
    type PqeTransaction,
    type PqeWalletWithBalances,
} from '@perawallet/wallet-core-pq-enterprise'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useErrorToast } from '@hooks/useErrorToast'
import { useRequirePinVerification } from '@modules/security'

export type PqePendingApproval = {
    approval: PqeApproval
    /** The transfer the approval is for, when the list has it. */
    transaction?: PqeTransaction
}

export type UsePqEnterpriseWorkspaceScreenResult = {
    principalName: string
    apiUrl: string
    wallets: PqeWalletWithBalances[]
    pendingApprovals: PqePendingApproval[]
    transactions: PqeTransaction[]
    isLoading: boolean
    error: Nullable<Error>
    busyId?: string
    isCreatingWallet: boolean
    handleCreateWallet: () => Promise<void>
    handleSend: (walletId: string) => void
    handleDecide: (approvalId: string, value: PqeDecision) => Promise<void>
    handleSubmit: (transactionId: string) => Promise<void>
    handleDisconnect: () => void
}

export const usePqEnterpriseWorkspaceScreen =
    (): UsePqEnterpriseWorkspaceScreenResult => {
        const navigation = useAppNavigation()
        const { showError } = useErrorToast()
        const { requirePinVerification } = useRequirePinVerification()
        const connection = usePqeStore(state => state.connection)
        const { wallets, isLoading, error } = usePqeWalletsQuery()
        const activity = usePqeActivityQuery()
        const decide = useDecidePqeApprovalMutation()
        const submit = useSubmitPqeTransactionMutation()
        const createWallet = useCreatePqeWalletMutation()
        const disconnect = useDisconnectPqe()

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
            (approvalId: string, value: PqeDecision) =>
                runVerified(() => decide.mutateAsync({ approvalId, value })),
            [runVerified, decide],
        )
        const handleSubmit = useCallback(
            (transactionId: string) =>
                runVerified(() => submit.mutateAsync(transactionId)),
            [runVerified, submit],
        )
        const handleCreateWallet = useCallback(
            () => runVerified(() => createWallet.mutateAsync()),
            [runVerified, createWallet],
        )
        const handleSend = useCallback(
            (walletId: string) =>
                navigation.push('PqEnterpriseSend', { walletId }),
            [navigation],
        )
        const handleDisconnect = useCallback(() => {
            disconnect()
            navigation.goBack()
        }, [disconnect, navigation])

        let busyId: Optional<string>
        if (decide.isPending) busyId = decide.variables.approvalId
        else if (submit.isPending) busyId = submit.variables

        const pendingApprovals = activity.approvals.map(approval => ({
            approval,
            transaction: activity.transactions.find(
                tx => tx.approvalId === approval.id,
            ),
        }))

        return {
            principalName: connection?.principalName ?? '',
            apiUrl: connection?.apiUrl ?? '',
            wallets,
            pendingApprovals,
            transactions: activity.transactions,
            isLoading: isLoading || activity.isLoading,
            error,
            busyId,
            isCreatingWallet: createWallet.isPending,
            handleCreateWallet,
            handleSend,
            handleDecide,
            handleSubmit,
            handleDisconnect,
        }
    }
