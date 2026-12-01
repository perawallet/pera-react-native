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
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'

export type UseChainLabelOptions = {
    label?: string
    isTestnet?: boolean
}

export type UseChainLabelResult = {
    label: string
    testnetBadgeLabel: Optional<string>
}

/** Names a chain's network ("Ethereum network") for any chain, such as one per list row. */
export const useChainNetworkLabel = (): ((chainId: ChainId) => string) => {
    const { t } = useLanguage()
    return useCallback(
        (chainId: ChainId) =>
            t('account_details.assets.chain_network', {
                chain: chainDisplayNameOf(chainId) ?? chainId,
            }),
        [t],
    )
}

export const useChainLabel = (
    chainId: ChainId,
    options?: UseChainLabelOptions,
): UseChainLabelResult => {
    const { t } = useLanguage()
    const labelOf = useChainNetworkLabel()
    return {
        label: options?.label ?? labelOf(chainId),
        testnetBadgeLabel: options?.isTestnet
            ? t('common.network_label.testnet')
            : undefined,
    }
}
