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
    isPqEnterpriseAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { usePqeActivityQuery } from '@perawallet/wallet-core-pq-enterprise'
import { useAppNavigation } from '@hooks/useAppNavigation'

export type UsePqeTransfersRowResult = {
    isVisible: boolean
    pendingCount: number
    handlePress: () => void
}

export const usePqeTransfersRow = (
    account: WalletAccount,
): UsePqeTransfersRowResult => {
    const navigation = useAppNavigation()
    const isVisible = isPqEnterpriseAccount(account)
    const { pending } = usePqeActivityQuery(
        isPqEnterpriseAccount(account) ? account.custody.walletId : undefined,
    )
    const handlePress = useCallback(
        () =>
            navigation.navigate('PqEnterprise', {
                screen: 'PqEnterpriseApprovals',
                params: { accountId: account.id },
            }),
        [navigation, account.id],
    )
    return { isVisible, pendingCount: pending.length, handlePress }
}
