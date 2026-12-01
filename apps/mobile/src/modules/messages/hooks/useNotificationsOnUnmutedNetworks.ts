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
import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import {
    useChainsDeviceCanMute,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import type { PeraNotification } from '@perawallet/wallet-core-messages'
import { notificationChainOf } from '../utils/notificationChainOf'

/**
 * Drops the rows of a switched-off network. The backend writes a row for a
 * muted chain and skips only the push, so the list hides it on the client.
 * Only a network whose switch is listed hides rows, so a hidden row can
 * always be brought back.
 */
export const useNotificationsOnUnmutedNetworks = (
    notifications: PeraNotification[],
): PeraNotification[] => {
    const accounts = useAllAccounts()
    const mutedChainIds = useDeviceStore(state => state.mutedChainIds)
    const listedChainIds = useChainsDeviceCanMute(accounts)

    return useMemo(() => {
        const hidden = new Set(
            mutedChainIds.filter(chainId => listedChainIds.includes(chainId)),
        )
        if (hidden.size === 0) return notifications
        return notifications.filter(notification => {
            const chainId = notificationChainOf(notification, accounts)
            return chainId === undefined || !hidden.has(chainId)
        })
    }, [notifications, accounts, mutedChainIds, listedChainIds])
}
