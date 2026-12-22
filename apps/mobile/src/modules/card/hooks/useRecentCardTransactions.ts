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
    useCardTransactionsQuery,
    type CardTransaction,
} from '@perawallet/wallet-core-card'
import { useNetworkStatus } from '@modules/network'
import { useCardScope } from './useCardScope'

/** Why there is no transaction to show; all false once a list was read. */
export type CardTransactionsLoadState = {
    isLoading: boolean
    isOffline: boolean
    isError: boolean
    isRetrying: boolean
    onRetry: () => void
}

export type UseRecentCardTransactionsResult = {
    transactions: CardTransaction[]
    loadState: CardTransactionsLoadState
}

export const useRecentCardTransactions =
    (): UseRecentCardTransactionsResult => {
        const scope = useCardScope()
        const { hasInternet } = useNetworkStatus()
        const {
            transactions,
            isLoading,
            isPending,
            isPaused,
            isError,
            isFetching,
            refetch,
        } = useCardTransactionsQuery(scope)

        const onRetry = useCallback(() => {
            void refetch()
        }, [refetch])

        return {
            transactions,
            loadState: {
                isLoading,
                isOffline: (isPending && isPaused) || (isError && !hasInternet),
                isError,
                isRetrying: isFetching,
                onRetry,
            },
        }
    }
