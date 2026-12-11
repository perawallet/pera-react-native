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

import { useEffect } from 'react'
import {
    useConnectionSigningAdapter,
    watchLockNotices,
    watchWalletNotices,
    type ConnectionRegistry,
} from '@perawallet/wallet-core-connections'
import { isAppLocked, useSecurityStore } from '@perawallet/wallet-core-security'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import {
    clearActiveWalletConnectV1Delivery,
    setActiveWalletConnectV1Delivery,
} from '@modules/walletconnect'
import { useShowDappTransaction } from '../hooks'
import {
    getConnectionsRuntime,
    retainConnectionsRuntime,
} from './connectionsRuntime'
import { useConnectionsBoot } from './useConnectionsBoot'
import { useConnectionErrorToasts } from './useConnectionErrorToasts'
import { useNetworkSwitchPrompt } from './useNetworkSwitchPrompt'
import { useWatchAssetPrompt } from './useWatchAssetPrompt'
import { useProposalQueue } from './useProposalQueue'

/** One registry per JS runtime; see `getConnectionsRuntime`. */
export const useConnectionsProvider = (): ConnectionRegistry => {
    const { registry, v1Handler } = getConnectionsRuntime()

    useEffect(() => {
        setActiveWalletConnectV1Delivery(v1Handler)
        const release = retainConnectionsRuntime('delivery')
        return () => {
            if (release()) clearActiveWalletConnectV1Delivery(v1Handler)
        }
    }, [v1Handler])

    const confirmNetworkSwitch = useNetworkSwitchPrompt()
    const confirmWatchAsset = useWatchAssetPrompt()
    const showTransaction = useShowDappTransaction()
    useConnectionSigningAdapter(registry, ALGORAND_CHAIN_ID, {
        confirmNetworkSwitch,
        confirmWatchAsset,
        showTransaction,
    })
    useEffect(() => watchWalletNotices(registry), [registry])
    useEffect(
        () =>
            watchLockNotices(registry, isAppLocked(), listener =>
                useSecurityStore.subscribe(state =>
                    listener(state.isAppLockActive),
                ),
            ),
        [registry],
    )
    useConnectionsBoot(registry)
    const proposals = useProposalQueue(registry)
    useConnectionErrorToasts(registry, proposals)

    return registry
}
