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
import { withPqeSession } from '../api/session'
import type { PqeApproval, PqeTransaction } from '../models'
import { usePqeStore } from '../store/store'
import { pqeQueryKeys } from './querykeys'

// Statuses move in seconds once a transfer is submitted; poll while the screen is up.
const ACTIVITY_REFETCH_MS = 5000

export type UsePqeActivityQueryResult = {
    transactions: PqeTransaction[]
    approvals: PqeApproval[]
    isLoading: boolean
}

export const usePqeActivityQuery = (): UsePqeActivityQueryResult => {
    const credentialId = usePqeStore(state => state.connection?.credentialId)
    const transactions = useQuery({
        queryKey: pqeQueryKeys.transactions(credentialId),
        queryFn: credentialId
            ? () => withPqeSession(fetchTransactions)
            : skipToken,
        refetchInterval: ACTIVITY_REFETCH_MS,
    })
    const approvals = useQuery({
        queryKey: pqeQueryKeys.approvals(credentialId),
        queryFn: credentialId
            ? () => withPqeSession(fetchPendingApprovals)
            : skipToken,
        refetchInterval: ACTIVITY_REFETCH_MS,
    })
    return {
        transactions: transactions.data ?? [],
        approvals: approvals.data ?? [],
        isLoading: transactions.isLoading || approvals.isLoading,
    }
}
