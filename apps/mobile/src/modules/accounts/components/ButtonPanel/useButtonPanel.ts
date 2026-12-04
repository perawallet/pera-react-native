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
import {
    useSwapScope,
    useSwapSourceScope,
    useSwapsStore,
} from '@perawallet/wallet-core-swaps'
import {
    useAccountCapabilityScope,
    useAccountChainOptionsResolver,
    useAccountHoldingSources,
    isPqEnterpriseAccount,
    sendsThroughCustodian,
    useCanSignWithCheck,
} from '@perawallet/wallet-core-accounts'
import { nativeAssetFor } from '@perawallet/wallet-core-assets'
import { trackEvent, HomeEvent, AnalyticsMetadataKey } from '@analytics'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useSelectedNetworkSource } from '../../hooks/useSelectedNetworkSource'
import { useAccountOverviewModal } from '../AccountOverview/AccountOverviewModalContext'

export type UseButtonPanelResult = {
    canSwap: boolean
    canSend: boolean
    canReceive: boolean
    canApprove: boolean
    handleSwap: () => void
    handleSend: () => void
    handleReceive: () => void
    handleApprove: () => void
    handleMore: () => void
}

export const useButtonPanel = (): UseButtonPanelResult => {
    const navigation = useAppNavigation()
    const { account, openSendFunds, openReceiveFunds, openAccountOptions } =
        useAccountOverviewModal()
    // Each button shows when any chain the account holds serves it (and, for
    // a signing flow, something held signs for it there); the flow it opens
    // asks which chain when more than one does.
    const canSignOn = useCanSignWithCheck()
    // A network chip pins Swap to that network, with no fallback: opening an
    // Algorand pair from the Ethereum tab is the wrong network.
    const filterChainId = useSelectedNetworkSource(
        useAccountHoldingSources(account),
    )?.scope.chainId
    const swapChainId = useSwapScope(account, filterChainId)?.chainId
    const setSwapAccountId = useSwapsStore(state => state.setAccountId)
    // The stored id rather than useSwapAccount, which would re-render Home on
    // every chain-state write. Unset, Swap is on Home's account.
    const swapAccountId = useSwapsStore(state => state.accountId)
    const isSwapOnAccount =
        swapAccountId === null || swapAccountId === account.id
    // Swap already opens on its current chain, so only a move to another chain
    // needs a starting asset; moving Swap to this account resets its pair, so
    // that move needs one too.
    const openSwapChainId = useSwapSourceScope(account)?.chainId
    const startChainId =
        filterChainId && (!isSwapOnAccount || filterChainId !== openSwapChainId)
            ? filterChainId
            : undefined
    const canSwap = swapChainId !== undefined && canSignOn(account, swapChainId)
    const sendOptionsOf = useAccountChainOptionsResolver('send')
    const canSend = useMemo(
        () =>
            sendOptionsOf(account).some(
                option =>
                    option.isEnabled &&
                    (canSignOn(account, option.chainId) ||
                        sendsThroughCustodian(account, option.chainId)),
            ),
        [sendOptionsOf, canSignOn, account],
    )
    const canReceive = useAccountCapabilityScope(account, 'receive') !== null
    const canApprove = isPqEnterpriseAccount(account)

    const handleSwap = useCallback(() => {
        if (!swapChainId) return
        trackEvent(HomeEvent.Swap, {
            [AnalyticsMetadataKey.ChainId]: swapChainId,
        })
        setSwapAccountId(account.id)
        navigation.replace('TabBar', {
            screen: 'Swap',
            params: startChainId
                ? {
                      assetIn: {
                          chainId: startChainId,
                          assetId: nativeAssetFor(startChainId).assetId,
                      },
                  }
                : undefined,
        })
    }, [swapChainId, startChainId, setSwapAccountId, account.id, navigation])

    const handleApprove = useCallback(
        () =>
            navigation.navigate('PqEnterprise', {
                screen: 'PqEnterpriseApprovals',
                params: { accountId: account.id },
            }),
        [navigation, account.id],
    )

    return {
        canSwap,
        canSend,
        canReceive,
        canApprove,
        handleSwap,
        handleSend: openSendFunds,
        handleReceive: openReceiveFunds,
        handleApprove,
        handleMore: openAccountOptions,
    }
}
