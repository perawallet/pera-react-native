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
    createConnectionRegistry,
    isConnectionRevokedForAccountRemoval,
    waitForAccountsHydration,
    type ConnectionRegistry,
} from '@perawallet/wallet-core-connections'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { signingAccountAddressesOn } from '@perawallet/wallet-core-accounts'
import { config } from '@perawallet/wallet-core-config'
// lanekeep-ignore-next-line pera/no-wc-imports-in-connections-module reason: the composition root is the one place the app names a handler
import { createWalletConnectV1Handler } from '@perawallet/wallet-core-walletconnect'
// lanekeep-ignore-next-line pera/no-wc-imports-in-connections-module reason: the composition root is the one place the app names a handler
import { createWalletConnectV2Handler } from '@perawallet/wallet-core-walletconnect/v2'
import { createEip1193ConnectionHandler } from '@perawallet/wallet-core-dapp'
import { isAppLocked, whenAppUnlocked } from '@perawallet/wallet-core-security'
import { assessSiteSafety } from '@perawallet/wallet-core-site-safety'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { webViewDappTransport } from '@modules/webview'
import { setConnectionsRuntimeReset } from './connectionsRuntimeReset'

type ConnectionsRuntime = {
    registry: ConnectionRegistry
    v1Handler: ReturnType<typeof createWalletConnectV1Handler>
}

const getNetworkId = (chainId: ChainId) => getSelectedScope(chainId).networkId

const isDappConnectEnabled = (chainId: ChainId): boolean => {
    const { chains } = getProvider()
    return chains.has(chainId) && chains.capabilities(chainId).dappConnect
}

let runtime: Nullable<ConnectionsRuntime> = null
type HolderKind = 'delivery' | 'registry' | 'boot'
const holders: Record<HolderKind, number> = {
    delivery: 0,
    registry: 0,
    boot: 0,
}

/**
 * Built once per JS runtime: Android recreates the React tree inside a live
 * runtime, and a second registry would strand a request surfaced before the
 * remount: it answers through the old handler's emptied connector map. A
 * remount tears this one down and boots it again.
 *
 * Runs during render, so a throwing factory would take the whole provider
 * down; the WalletConnect handlers build their transports in `initialize()`.
 */
export const getConnectionsRuntime = (): ConnectionsRuntime => {
    if (runtime) return runtime
    const registry = createConnectionRegistry({
        store: getProvider().connections.store,
    })
    // Injected, on the WalletConnect handlers: a store default would drag the
    // blockchain package into every importer's graph, `apps/browser`
    // included.
    const v1Handler = createWalletConnectV1Handler({
        chainId: ALGORAND_CHAIN_ID,
        getNetworkId,
        restoreWhen: waitForAccountsHydration,
        shouldRevokeForAccountRemoval: isConnectionRevokedForAccountRemoval,
    })
    registry.register(v1Handler)
    registry.register(
        createWalletConnectV2Handler({
            getNetworkId,
            isDappConnectEnabled,
            // Empty when no Reown project is provisioned for the build;
            // the handler then logs and refuses v2 pairings rather than
            // failing the boot.
            projectId: config.reownProjectId,
            keyValueStorage: getProvider().keyValueStorage,
            // Loading the v2 SDK holds the JS thread for seconds; at boot
            // that delayed the PIN pad and the biometric prompt.
            startWhen: async () => {
                await whenAppUnlocked()
                await waitForAccountsHydration()
            },
            shouldRevokeForAccountRemoval: isConnectionRevokedForAccountRemoval,
            // The handler passes its codec's normalized form (EVM
            // checksum case), which the store need not share.
            canSignWith: (chainId, address) =>
                addressCodecs.has(chainId) &&
                signingAccountAddressesOn(chainId).some(held =>
                    addressCodecs.get(chainId).areEqual(held.address, address),
                ),
        }),
    )
    webViewDappTransport.bindLockState(isAppLocked)
    registry.register(
        createEip1193ConnectionHandler({
            transport: webViewDappTransport,
            getNetworkId,
            isDappConnectEnabled,
            getAccounts: signingAccountAddressesOn,
            siteWarningOf: async origin =>
                (await assessSiteSafety({ urls: [origin] })).kind,
            isWalletLocked: isAppLocked,
            shouldProposeEveryServedChain: true,
        }),
    )
    runtime = { registry, v1Handler }
    setConnectionsRuntimeReset(() => {
        runtime = null
        holders.delivery = 0
        holders.registry = 0
        holders.boot = 0
    })
    return runtime
}

/**
 * The runtime outlives any one provider mount, and an Android remount can run
 * the new tree's effects before the old tree's cleanups. The returned release
 * is idempotent and reports whether it was the last holder of that kind, so
 * only the last one clears the shared delivery slot or active registry, or
 * tears the registry down. A wipe re-boots the sole boot holder, which
 * releases as last and so still tears down.
 */
export const retainConnectionsRuntime = (kind: HolderKind): (() => boolean) => {
    holders[kind] += 1
    let released = false
    return () => {
        if (released) return false
        released = true
        holders[kind] -= 1
        return holders[kind] === 0
    }
}
