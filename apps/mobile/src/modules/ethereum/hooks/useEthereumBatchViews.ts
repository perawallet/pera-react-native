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

import { useMemo } from 'react'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    readEthereumNative,
    type EthereumTransactionView,
} from '@perawallet/wallet-core-chain-ethereum'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useSigningPipeline } from '@perawallet/wallet-core-signing'
import { useSignRequestScope } from '@modules/signing'

export type UseEthereumBatchViewsResult = {
    scope: ChainScope
    /** Null when a call can't be read, so nothing about the batch can be summed. */
    views: Nullable<EthereumTransactionView[]>
}

/** Every call of the transaction list under review, in order. */
export const useEthereumBatchViews = (): UseEthereumBatchViewsResult => {
    const { allTransactions, currentRequest } = useSigningPipeline()
    const scope = useSignRequestScope(currentRequest)
    const views = useMemo(() => {
        try {
            return allTransactions.map(readEthereumNative)
        } catch {
            return null
        }
    }, [allTransactions])
    return { scope, views }
}
