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

import { skipToken, useQuery } from '@tanstack/react-query'
import {
    fetchPendingApprovals,
    fetchTransactions,
} from '@perawallet/wallet-extension-pq-enterprise'
import type { Optional } from '@perawallet/wallet-core-shared'
import { withPqeSession } from '../api/session'
import type { PqeApproval, PqeTransaction } from '../models'
import { usePqeStore } from '../store/store'
import { pqeQueryKeys } from './querykeys'

// Statuses move in seconds once a transfer is requested; poll while a PQ Enterprise account is on screen.
const ACTIVITY_REFETCH_MS = 5000

export type PqePendingTransfer = {
    approval: PqeApproval
    transaction: PqeTransaction
}

export type UsePqeActivityQueryResult = {
    /** The wallet's transfers waiting on an approval, newest first. */
    pending: PqePendingTransfer[]
    /** Every transfer of the wallet, newest first. */
    transfers: PqeTransaction[]
    isLoading: boolean
}

/** Off (and empty) without a `walletId`, so a screen can call it for any account. */
export const usePqeActivityQuery = (
    walletId: Optional<string>,
): UsePqeActivityQueryResult => {
    const credentialId = usePqeStore(state => state.connection?.credentialId)
    const isEnabled = !!credentialId && !!walletId
    const transactions = useQuery({
        queryKey: pqeQueryKeys.transactions(credentialId),
        queryFn: isEnabled
            ? () => withPqeSession(fetchTransactions)
            : skipToken,
        refetchInterval: ACTIVITY_REFETCH_MS,
    })
    const approvals = useQuery({
        queryKey: pqeQueryKeys.approvals(credentialId),
        queryFn: isEnabled
            ? () => withPqeSession(fetchPendingApprovals)
            : skipToken,
        refetchInterval: ACTIVITY_REFETCH_MS,
    })
    const transfers = (transactions.data ?? [])
        .filter(transaction => transaction.walletId === walletId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const pending = transfers.flatMap(transaction => {
        const approval = (approvals.data ?? []).find(
            item => item.id === transaction.approvalId,
        )
        return approval ? [{ approval, transaction }] : []
    })
    return {
        pending,
        transfers,
        isLoading: transactions.isLoading || approvals.isLoading,
    }
}
