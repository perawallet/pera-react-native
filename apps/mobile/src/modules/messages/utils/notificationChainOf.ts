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

import {
    chainIdOfAddress,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { linkTargetOf, parseDeeplink } from '@perawallet/wallet-core-deeplinks'
import type { PeraNotification } from '@perawallet/wallet-core-messages'
import type { Optional } from '@perawallet/wallet-core-shared'

/**
 * The network a row belongs to: its link's target, else the one chain the
 * wallet holds its address on. An address held on several chains (an EVM key
 * is one address on every EVM network) names none.
 */
export const notificationChainOf = (
    notification: PeraNotification,
    accounts: readonly WalletAccount[],
): Optional<ChainId> => {
    if (notification.url) {
        const link = parseDeeplink(notification.url)
        const target = link ? linkTargetOf(link) : undefined
        if (target) return target.chainId
    }
    const address = notification.accountAddress
    if (!address) return undefined
    const held = new Set<ChainId>()
    for (const account of accounts) {
        const chainId = chainIdOfAddress(account, address)
        if (chainId !== undefined) held.add(chainId)
    }
    return held.size === 1 ? [...held][0] : undefined
}
