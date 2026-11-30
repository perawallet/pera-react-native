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

import { EmptyState, type EmptyStateAction } from '@components/EmptyState'
import { useLanguage } from '@hooks/useLanguage'
import {
    useNetworkFundingState,
    type NetworkFundingStateProps,
} from './useNetworkFundingState'

export type { NetworkFundingStateProps }

export const NetworkFundingState = (props: NetworkFundingStateProps) => {
    const { t } = useLanguage()
    const {
        title,
        body,
        canReceive,
        canBuy,
        canSwap,
        swapTitle,
        handleReceive,
        handleBuy,
        handleSwap,
    } = useNetworkFundingState(props)

    const secondaryActions: EmptyStateAction[] = []
    if (canBuy) {
        secondaryActions.push({
            label: t('asset_details.action_buttons.buy'),
            onPress: handleBuy,
            testID: 'network_funding_buy_button',
        })
    }
    if (canSwap) {
        secondaryActions.push({
            label: swapTitle,
            onPress: handleSwap,
            testID: 'network_funding_swap_button',
        })
    }

    return (
        <EmptyState
            visual='assets'
            placement='inline'
            title={title}
            body={body}
            action={
                canReceive
                    ? {
                          label: t('asset_details.action_buttons.receive'),
                          icon: 'inflow',
                          onPress: handleReceive,
                          testID: 'network_funding_receive_button',
                      }
                    : undefined
            }
            secondaryActions={secondaryActions}
            testID='network_funding_state'
        />
    )
}
