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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    chainAccountOf,
    firstUnreachableChainsNote,
    firstPreferredAccountId,
    useAllAccounts,
    useSelectedAccountId,
    useSigningAccountsOn,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    i18nKey,
    isEvmChainId,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    chainNetworkOf,
    useSelectedScope,
    type ChainNetworkLabel,
} from '@perawallet/wallet-core-chain-shared'
import {
    resolveDisplayableVerificationTier,
    useProjectByUrlQuery,
    type VerificationTier,
} from '@perawallet/wallet-core-projects'
import type { ConnectionPeer } from '@perawallet/wallet-extension-connections'
import type { Nullable, Maybe, Optional } from '@perawallet/wallet-core-shared'
import {
    canShowSiteAsVerified,
    isSiteFlagged,
} from '@perawallet/wallet-core-site-safety'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import {
    useSiteSafetyGate,
    type UseSiteSafetyGateResult,
} from '@modules/site-safety'
import {
    openValidatedBrowserUrl,
    toValidatedBrowserUrl,
} from '@modules/webview'
import { useApprovalArming } from '@hooks/useApprovalArming.web'
import { useApprovalConfirmedStore } from '@hooks/useApprovalConfirmedStore.web'
import { useLanguage } from '@hooks/useLanguage'
import { toPeerDisplayText, toPeerHostLabel } from '@utils/peerDisplay'
import {
    toConnectionPermissions,
    type ConnectionPermission,
} from '@modules/walletconnect'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { useDappRequest } from '../../hooks/useDappRequest.web'

type UseWcConnectScreenResult = {
    /** `null` until a `connection-proposal` approval has loaded. */
    peer: Nullable<ConnectionPeer>
    /** The dApp-asserted name, cleaned and clamped for display. */
    peerName: string
    /** What the methods the peer asked for grant, in plain terms; never defaulted to a full set. */
    permissions: ConnectionPermission[]
    /** Browser-verified origin of the requesting tab, the ONE trustworthy origin here; absent for paste/QR. */
    requesterOrigin?: string
    /** `requesterOrigin` as its host, for display. */
    requesterOriginLabel?: string
    /** True when the peer-asserted url is not the requesting tab, so the screen warns. */
    isRequesterOriginDistinct: boolean
    /** The chain the proposal asks for; the listed accounts and addresses are on it. */
    chainId: ChainId
    /** The proposal's chain and the wallet's network on it; absent for Algorand, whose network TestnetIndicator names. */
    chainNetwork?: ChainNetworkLabel
    /** The dApp registry's tier for the peer url, positive only when the requesting tab is that site. */
    verificationTier?: VerificationTier
    /** Accounts with an address on `chainId` that something held can sign for. */
    accounts: WalletAccount[]
    /** Account ids; each approves with its address on `chainId`. At most one on an EVM chain. */
    selected: Set<string>
    /** Picks the account on an EVM chain, toggles it on any other; ignored until armed. */
    handleAccountPress: (accountId: string) => void
    /** An EVM chain grants exactly one account, so its list picks one rather than several. */
    isEvm: boolean
    /** The window has seen local input; the account rows stay disabled until then. */
    isArmed: boolean
    canConnect: boolean
    isLoading: boolean
    isConnecting: boolean
    /** The grant reached the dApp; shown briefly before the window closes. */
    isConfirmed: boolean
    handleConnect: () => void
    handleCancel: () => void
    /** The dApp-asserted url's host (punycode); rendered as text, never trusted. */
    peerUrlLabel?: string
    /** False when the peer url fails the https gate, so it renders unlinked. */
    canOpenPeerUrl: boolean
    handlePressUrl: () => void
    /** A decision failed to reach the bridge; the button stays spinning by design. */
    deliveryError: boolean
    siteSafety: UseSiteSafetyGateResult
    /** Shown in place of the account list when no account can connect. */
    noAccountsNote: string
}

// The active account when it is signable, otherwise nothing pre-checked
// rather than a row that can't be granted.
const initialSelection = (
    activeAccountId: Maybe<string>,
    accounts: WalletAccount[],
): Set<string> =>
    activeAccountId && accounts.some(a => a.id === activeAccountId)
        ? new Set([activeAccountId])
        : new Set()

// A page-opened window offers no default for the same reason the list
// pre-checks nothing: see `useApprovalArming`.
const evmAccountIdOf = (
    accounts: WalletAccount[],
    pickedId: Nullable<string>,
    selectedAccountId: Maybe<string>,
    isPageOpened: boolean,
): Nullable<string> => {
    if (!isPageOpened) {
        return firstPreferredAccountId(accounts, [pickedId, selectedAccountId])
    }
    return accounts.some(({ id }) => id === pickedId) ? pickedId : null
}

// Compared as ORIGINS: a peer url routinely carries a path or trailing slash
// where `requesterOrigin` is bare. An unparseable url counts as distinct.
const isDistinctFromPeerUrl = (
    requesterOrigin: Optional<string>,
    peerUrl: string,
): boolean => {
    if (!requesterOrigin) return false
    try {
        return new URL(peerUrl).origin !== requesterOrigin
    } catch {
        return true
    }
}

export const useWcConnectScreen = (): UseWcConnectScreenResult => {
    const { approval, isLoading, approve, reject, deliveryError } =
        useDappRequest()
    const proposal =
        approval?.kind === 'connection-proposal' ? approval : undefined
    // Every proposal reaching this window names one chain.
    const home = useHomeChainScope()
    const chainId = proposal?.requested.chains[0] ?? home.chainId
    const accounts = useSigningAccountsOn([chainId])
    const { t } = useLanguage()
    const allAccounts = useAllAccounts()
    const noAccountsNote = useMemo(
        () =>
            t(
                firstUnreachableChainsNote(allAccounts, [chainId]) ??
                    i18nKey('walletconnect.request.no_accounts'),
            ),
        [allAccounts, chainId, t],
    )
    const scope = useSelectedScope(chainId)
    // Only Algorand's Pera backend serves the dApp registry, and it is keyed by
    // url alone, so every chain's proposal is checked against it there.
    const registryScope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { selectedAccountId } = useSelectedAccountId()

    // The tab the browser says sent the request, then the page's claimed url.
    const siteSafety = useSiteSafetyGate({
        urls: [proposal?.requesterOrigin, proposal?.peer.url],
    })

    const isArmed = useApprovalArming()
    const [selected, setSelected] = useState<Set<string>>(() => new Set())

    // A default account only for a pairing the user started inside the wallet
    // (paste, QR) — see `useApprovalArming` for why a page-initiated one gets
    // none. Waits for the account store to rehydrate in this fresh window;
    // seeding from an empty list would be a one-shot that never retries.
    const hasSeededRef = useRef(false)
    useEffect(() => {
        if (hasSeededRef.current || !proposal || accounts.length === 0) return
        hasSeededRef.current = true
        if (proposal.requesterOrigin) return
        setSelected(initialSelection(selectedAccountId, accounts))
    }, [proposal, selectedAccountId, accounts])
    const [isConnecting, setIsConnecting] = useState(false)
    const isConfirmed = useApprovalConfirmedStore(state => state.isConfirmed)

    const isEvm = isEvmChainId(chainId)
    const [pickedEvmAccountId, setPickedEvmAccountId] =
        useState<Nullable<string>>(null)
    const evmAccountId = isEvm
        ? evmAccountIdOf(
              accounts,
              pickedEvmAccountId,
              selectedAccountId,
              !!proposal?.requesterOrigin,
          )
        : null

    // Gated like Connect, so after arming a decoy still needs a pick and Connect
    // at two separate spots.
    const handleAccountPress = useCallback(
        (accountId: string): void => {
            if (!isArmed) return
            if (isEvm) {
                setPickedEvmAccountId(accountId)
                return
            }
            setSelected(prev => {
                const next = new Set(prev)
                if (next.has(accountId)) {
                    next.delete(accountId)
                } else {
                    next.add(accountId)
                }
                return next
            })
        },
        [isArmed, isEvm],
    )

    const selectedIds = useMemo(
        () => (isEvm ? new Set(evmAccountId ? [evmAccountId] : []) : selected),
        [isEvm, evmAccountId, selected],
    )

    // An account picked and then dropped from the list is not granted.
    const addresses = useMemo(() => {
        return [...selectedIds].flatMap(id => {
            const account = accounts.find(a => a.id === id)
            const address = account && chainAccountOf(account, chainId)?.address
            return address ? [address] : []
        })
    }, [selectedIds, accounts, chainId])

    const handleConnect = useCallback((): void => {
        if (!isArmed || !siteSafety.isApprovalAllowed || isConnecting) return
        if (addresses.length === 0) return
        setIsConnecting(true)
        // No `finally` reset: approve() settles the approval and closes this
        // window. A failed approve leaves the button spinning rather than
        // inviting a second grant against a half-completed handshake.
        void approve(addresses, siteSafety.verdict.kind)
    }, [
        approve,
        addresses,
        isArmed,
        siteSafety.isApprovalAllowed,
        siteSafety.verdict.kind,
        isConnecting,
    ])

    const isRequesterOriginDistinct = isDistinctFromPeerUrl(
        proposal?.requesterOrigin,
        proposal?.origin ?? '',
    )

    const { data: project } = useProjectByUrlQuery({
        scope: registryScope,
        url: proposal?.peer.url,
        isEnabled: !!proposal?.peer.url,
    })
    // The registry is keyed by the peer-asserted url, so a positive tier only
    // shows when the browser-verified tab is that same site. A page asserting
    // someone else's url never inherits their checkmark.
    const verificationTier = resolveDisplayableVerificationTier(
        project,
        isRequesterOriginDistinct || !canShowSiteAsVerified(siteSafety.verdict)
            ? undefined
            : proposal?.requesterOrigin,
        isSiteFlagged(siteSafety.verdict),
    )

    const handleCancel = useCallback((): void => {
        void reject()
    }, [reject])

    // A new browser tab: nothing renders mobile's webview here.
    const handlePressUrl = useCallback((): void => {
        openValidatedBrowserUrl(proposal?.peer.url)
    }, [proposal])

    return {
        peer: proposal?.peer ?? null,
        peerName: toPeerDisplayText(proposal?.peer.name),
        permissions: proposal
            ? toConnectionPermissions(proposal.requested.methods)
            : [],
        requesterOrigin: proposal?.requesterOrigin,
        requesterOriginLabel: toPeerHostLabel(proposal?.requesterOrigin),
        isRequesterOriginDistinct,
        chainId,
        chainNetwork:
            chainId === home.chainId ? undefined : chainNetworkOf(scope),
        verificationTier,
        accounts,
        selected: selectedIds,
        handleAccountPress,
        isEvm,
        isArmed,
        canConnect:
            addresses.length > 0 && isArmed && siteSafety.isApprovalAllowed,
        isLoading,
        isConnecting: isConnecting && !isConfirmed,
        isConfirmed,
        handleConnect,
        handleCancel,
        peerUrlLabel: toPeerHostLabel(proposal?.peer.url),
        canOpenPeerUrl: toValidatedBrowserUrl(proposal?.peer.url) !== null,
        handlePressUrl,
        deliveryError,
        siteSafety,
        noAccountsNote,
    }
}
