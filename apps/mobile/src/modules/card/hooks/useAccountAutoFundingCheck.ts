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
    isCardKnownOnDevice,
    readCardAutoDrawEnabled,
} from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { logger, withTimeout } from '@perawallet/wallet-core-shared'
import { cardAccountAddressOf } from '../utils/cardAccountAddress'
import { canAutoFund } from './useCardFundingSourcePicker'
import { useCardScope } from './useCardScope'

const CHECK_TIMEOUT_MS = 8000

export type AccountAutoFunding = {
    /** Networks where it is on or could not be read; empty when it is off on all. */
    scopes: ChainScope[]
    /** The ones in `scopes` that could not be read: nothing says it is on there. */
    unreadScopes: ChainScope[]
}

type NetworkAnswer = { scope: ChainScope; isEnabled: boolean | 'unread' }

const readNetwork = async (
    scope: ChainScope,
    address: string,
): Promise<NetworkAnswer> => {
    try {
        const isEnabled = await withTimeout(
            readCardAutoDrawEnabled(scope, address),
            CHECK_TIMEOUT_MS,
            'card auto funding check',
        )
        return { scope, isEnabled }
    } catch (error) {
        logger.warn('[card] auto funding check failed', { error, scope })
        return { scope, isEnabled: 'unread' }
    }
}

/**
 * Asks every network of the card's chain whether a card can still draw from
 * `account`: removing it deletes its key for all of them, not just the selected
 * one. The stored funding type can't answer: it is forgotten when another card
 * user signs in.
 */
export const useAccountAutoFundingCheck = (
    account: WalletAccount,
): (() => Promise<AccountAutoFunding>) => {
    const { chainId } = useCardScope()

    return useCallback(async () => {
        const address = cardAccountAddressOf(account, chainId)
        if (address === undefined) return { scopes: [], unreadScopes: [] }
        const answers = await Promise.all(
            getChainDescriptor(chainId)
                .networks.map(({ id }) => ({ chainId, networkId: id }))
                .filter(scope => canAutoFund(account, scope))
                .map(scope => readNetwork(scope, address)),
        )
        // A failed read alone is no sign of a card: it only counts on a device
        // that knows one, or next to a network that read on.
        const isUnreadKept =
            isCardKnownOnDevice() ||
            answers.some(({ isEnabled }) => isEnabled === true)
        const kept = answers.filter(
            ({ isEnabled }) =>
                isEnabled === true || (isEnabled === 'unread' && isUnreadKept),
        )
        return {
            scopes: kept.map(({ scope }) => scope),
            unreadScopes: kept
                .filter(({ isEnabled }) => isEnabled === 'unread')
                .map(({ scope }) => scope),
        }
    }, [account, chainId])
}
