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

import { useMemo, useState } from 'react'
import { useNavigation } from '@react-navigation/native'
import {
    findAccountByAddressOn,
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    isEvmChainId,
    toScopeKey,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    generateOrderedUniqueId,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { useWebView, toValidatedBrowserUrl } from '@modules/webview'
import { toPeerHostLabel } from '@utils/peerDisplay'
import {
    getPreferredDappIcon,
    toConnectionPermissions,
    uniqueChainIds,
    useChangeConnectionAccount,
    type ConnectionPermission,
} from '@modules/walletconnect'
import { useConnectionSettingsList } from '@modules/settings/hooks/useConnectionSettingsList'
import type { ConnectionSettingsRow } from '@perawallet/wallet-core-connections'
import { MAX_PEER_DESCRIPTION_LENGTH } from '@perawallet/wallet-core-walletconnect'
import {
    connectionKindCopy,
    isSiteConnectionKind,
    type ConnectionKindCopy,
} from '@modules/settings/utils/connectionKindCopy'
import { toPeerDisplayText, toPeerHostLabel } from '@utils/peerDisplay'

export type ConnectedNetworkLabel = {
    key: string
    chainId: ChainId
    chainName: string
    /** The network's own name, as its chain lists it. */
    label: string
}

export type ConnectedAccountRow = {
    account: WalletAccount
    /** The first chain of the session the account was found on; its address is the one shown. */
    chainId: ChainId
    networks: ConnectedNetworkLabel[]
}

/**
 * One row per wallet account the session holds, with the networks it is
 * usable on. A scope whose network the chain's descriptor does not list (an
 * Algorand `custom` slot, which names a node and not a network a user picks)
 * is left out.
 */
const toConnectedAccountRows = (
    scopes: readonly ChainScope[],
    addresses: readonly string[],
    accounts: readonly WalletAccount[],
): ConnectedAccountRow[] => {
    const { chains } = getProvider()
    const rows = new Map<
        string,
        {
            account: WalletAccount
            chainId: ChainId
            labels: Map<string, ConnectedNetworkLabel>
        }
    >()
    for (const scope of scopes) {
        if (!chains.has(scope.chainId)) continue
        const { descriptor } = chains.get(scope.chainId)
        const network = descriptor.networks.find(
            ({ id }) => id === scope.networkId,
        )
        if (!network) continue
        const key = toScopeKey(scope)
        const label = {
            key,
            chainId: scope.chainId,
            chainName: descriptor.displayName,
            label: network.displayName,
        }
        for (const address of addresses) {
            const account = findAccountByAddressOn(
                accounts,
                scope.chainId,
                address,
            )
            if (!account) continue
            const row = rows.get(account.id) ?? {
                account,
                chainId: scope.chainId,
                labels: new Map(),
            }
            row.labels.set(key, label)
            rows.set(account.id, row)
        }
    }
    return [...rows.values()].map(({ account, chainId, labels }) => ({
        account,
        chainId,
        networks: [...labels.values()],
    }))
}

export type UseSettingsWalletConnectDetailsScreenResult = {
    isSite: boolean
    /** The dApp's own words, safe to render; empty when it gave none. */
    peer: { name: string; url: string; description: string }
    copy: ConnectionKindCopy
    preferredIcon: Optional<string>
    connectedAccounts: ConnectedAccountRow[]
    permissions: ConnectionPermission[]
    isLoading: boolean
    deleteModalState: ReturnType<typeof useModalState>
    handleDelete: () => void
    /** Host of the dApp-asserted peer url, for display. */
    peerUrlLabel: Optional<string>
    handleOpenLink: () => void
    /** The session's first EVM chain; absent when it holds none. */
    evmChainId: Optional<ChainId>
    /** The account of the first EVM address the session holds; `null` once it left the wallet. */
    activeEvmAccount: Nullable<WalletAccount>
    isChangingAccount: boolean
    handleChangeAccount: () => Promise<void>
}

const hostOf = (url: Nullable<string>): Optional<string> => {
    if (!url) return undefined
    try {
        return new URL(url).host || undefined
    } catch {
        return undefined
    }
}

export const useSettingsWalletConnectDetailsScreen = (
    routeConnection: ConnectionSettingsRow,
): UseSettingsWalletConnectDetailsScreenResult => {
    const { revoke, connections } = useConnectionSettingsList()
    // The route param is a snapshot from when the screen opened; an account
    // change lands in the store.
    const connection =
        connections.find(({ id }) => id === routeConnection.id) ??
        routeConnection
    const { showError } = useErrorToast()
    const { t } = useLanguage()
    const deleteModalState = useModalState()
    const [isLoading, setIsLoading] = useState(false)
    const { pushWebView } = useWebView()
    const navigation = useNavigation()
    const accounts = useAllAccounts()

    const connectedAccounts = useMemo(
        () =>
            toConnectedAccountRows(
                connection.networks,
                connection.accounts,
                accounts,
            ),
        [connection.networks, connection.accounts, accounts],
    )

    const isSite = isSiteConnectionKind(connection.kind)
    // The peer url is dApp-asserted, never validated upstream; gate it to
    // https:// before it reaches the WebView. The label is read from the same
    // value, so the host shown is the host the tap opens.
    const openableUrl = toValidatedBrowserUrl(connection.peer.url)
    const peer = {
        name: toPeerDisplayText(connection.peer.name),
        // Host only and never clamped, so the view wraps it: a cut from the end
        // hides the registrable domain, and web ignores `ellipsizeMode`.
        url: toPeerDisplayText(
            hostOf(openableUrl) ?? toPeerHostLabel(connection.peer.url),
            Number.POSITIVE_INFINITY,
        ),
        description: toPeerDisplayText(
            connection.peer.description,
            // Already bounded when stored, but a session saved by an older version is not.
            MAX_PEER_DESCRIPTION_LENGTH,
        ),
    }
    const copy = connectionKindCopy(connection.kind)
    const preferredIcon = getPreferredDappIcon(connection.peer.icons)
    const permissions = useMemo(
        () => toConnectionPermissions(connection.permissions),
        [connection.permissions],
    )

    const handleDelete = () => {
        setIsLoading(true)
        void revoke(connection.id)
            .then(() => {
                // Only leave the screen once the session is genuinely gone —
                // otherwise the user returns to a list that still shows it.
                navigation.goBack()
            })
            .catch((error: unknown) => {
                showError(
                    error,
                    t('walletconnect.settings.disconnect_failed_title'),
                )
            })
            .finally(() => {
                setIsLoading(false)
                deleteModalState.close()
            })
    }

    const evmChainIds = useMemo(
        () =>
            uniqueChainIds(
                connection.networks
                    .map(({ chainId }) => chainId)
                    .filter(chainId => isEvmChainId(chainId)),
            ),
        [connection.networks],
    )
    const {
        evmChainId,
        activeEvmAccount,
        isChanging: isChangingAccount,
        handleChangeAccount,
    } = useChangeConnectionAccount({
        id: connection.id,
        accounts: connection.accounts,
        evmChainIds,
    })

    const handleOpenLink = () => {
        if (!openableUrl) return
        pushWebView({
            id: generateOrderedUniqueId(),
            url: openableUrl,
        })
    }

    return {
        isSite,
        peer,
        copy,
        preferredIcon,
        connectedAccounts,
        permissions,
        isLoading,
        deleteModalState,
        handleDelete,
        peerUrlLabel: toPeerHostLabel(connection.peer.url),
        handleOpenLink,
        evmChainId,
        activeEvmAccount,
        isChangingAccount,
        handleChangeAccount,
    }
}
