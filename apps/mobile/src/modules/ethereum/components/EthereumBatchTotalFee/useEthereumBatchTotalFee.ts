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
import type { Decimal } from 'decimal.js'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { ethereumBatchMaxFeeOf } from '@perawallet/wallet-core-chain-ethereum'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useEthereumBatchViews } from '../../hooks/useEthereumBatchViews'

export type UseEthereumBatchTotalFeeResult = {
    scope: ChainScope
    /** Wei: the most the whole batch can cost; null when a call's cost has no bound. */
    maxFee: Nullable<Decimal>
}

export const useEthereumBatchTotalFee = (): UseEthereumBatchTotalFeeResult => {
    const { scope, views } = useEthereumBatchViews()
    const maxFee = useMemo(
        () => (views ? ethereumBatchMaxFeeOf(views) : null),
        [views],
    )
    return { scope, maxFee }
}
