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

import { useCallback, useRef } from 'react'
import { Linking } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import {
    logger,
    type Maybe,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    clearEntryPoint,
    setEntryPoint,
    track,
} from '@perawallet/wallet-core-device'
import { useToast } from '@hooks/useToast'
import { nativeAssetFor } from '@perawallet/wallet-core-assets'
import {
    addressCandidatesOf,
    buildDeeplink,
    DeeplinkType,
    isNotificationAllowedDeeplinkType,
    isPeraOwnedDeeplink,
    isUnsupportedChainLink,
    linkNetworkMismatchOf,
    unsupportedActionChainOf,
    unsupportedLinkChainOf,
    type AddressCandidates,
    type BuildDeeplinkInput,
    type ChainLinkTarget,
    type LinkSource,
} from '@perawallet/wallet-core-deeplinks'
import { parseDeeplink } from '../parser'
import { isDevLocaleTourDeeplink } from '../dev-locale-tour-parser'
import { isDevE2eFixtureDeeplink } from '../dev-e2e-fixture-parser'
import {
    entryFlowOf,
    entryTargetOf,
    linkEntryOf,
    type LinkEntry,
} from '../link-entry'
import type { AppDeeplink } from '../types'
import {
    chainAccountOf,
    findAccountByAddressOn,
    findAccountByAnyChainAddress,
    getAllAccounts,
    getSelectedAccount,
    hdIndexOf,
    resolveAssetHolderAddress,
    useEnableChain,
    useSelectedAccountId,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { AssetRef, ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    useSwapChainResolver,
    useSwapsStore,
} from '@perawallet/wallet-core-swaps'
import {
    isRegisteredBottomSheetOpen,
    useBottomSheetStore,
} from '@modules/bottom-sheet'
import { BIDALI_SHEET_OPTIONS } from '@modules/gift-card'
import { usePendingSignaturesSheet } from '@modules/multisig'
import { useSendAccountResolver } from '@modules/transactions'
import {
    getBiometricSecurityLevel,
    hasStrongBiometricOrCredential,
} from '@perawallet/wallet-core-security'
import {
    getChainDescriptor,
    getSelectedScope,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useIsPeraCardEnabled } from '@hooks/useIsPeraCardEnabled'
import { useIsGiftCardsEnabled } from '@hooks/useIsGiftCardsEnabled'
import { useIsCloudBackupAvailable } from '@hooks/useIsCloudBackupAvailable'
import { useCapabilityCheck } from '@hooks/useCapability'
import { useCapableChainId } from '@hooks/useCapableChainIds'
import { navigateHome, navigateToScreen, pushScreen } from '../navigateToScreen'
import { useScannerRequestStore } from '@hooks/useScannerRequest'
import { useAccountDrawerRequestStore } from '@hooks/useAccountDrawerRequest'
import { useAccountTabRequestStore } from '@hooks/useAccountTabRequest'
import { capabilityRequirementForDeeplink } from '../capability-policy'
import {
    useAssetOptInDeeplink,
    useBrowserDeeplink,
    useChainActionDeeplink,
    useDiscoverPathDeeplink,
    usePassphraseBackupDeeplink,
    useE2eFixtureDeeplink,
    useLinkRecipientResolver,
    useLocaleTourDeeplink,
    usePeraWebImportDeeplink,
    useRecoverAddressDeeplink,
    useSendFundsDeeplink,
    useWalletConnectDeeplink,
    type SendFundsDeeplinkPrefill,
} from '../handlers'
import { useDeeplinkErrorHandler } from '../handlers/useDeeplinkErrorHandler'
import { openCardsDeeplink } from '../handlers/openCardsDeeplink'

type HandleDeepLink = (
    url: string,
    replaceCurrentScreen: Optional<boolean>,
    source: LinkSource,
    onError?: () => void,
    onSuccess?: () => void,
    onConnectionError?: () => void,
    /** Only for callers `source` cannot tell apart; never a trust signal. */
    entry?: LinkEntry,
) => Promise<void>

type UseDeepLinkResult = {
    isValidDeepLink: (url: string) => boolean
    /** False when the link parses to a type whose capability is off. */
    isDeepLinkAvailable: (url: string) => boolean
    handleDeepLink: HandleDeepLink
    parseDeeplink: typeof parseDeeplink
    buildDeeplink: (input: BuildDeeplinkInput) => string
}

const networkNameOf = ({ chainId, networkId }: ChainLinkTarget): string =>
    getChainDescriptor(chainId).networks.find(({ id }) => id === networkId)
        ?.displayName ??
    networkId ??
    ''

const chainNameOf = (chainId: ChainId): string =>
    getChainDescriptor(chainId).displayName

type LinkRefusal =
    | { kind: 'network-mismatch'; target: ChainLinkTarget }
    | { kind: 'unsupported-on-chain'; chainId: ChainId }
    | { kind: 'unavailable' }

const CHAIN_SELECTION_SHEET_OPTIONS = {
    size: 'auto',
    enablePanDownToClose: true,
    autoCreateContainer: false,
} as const

// Hoisted for a stable identity: `useDeeplinkListener`'s effects depend on it,
// and a per-render arrow re-registers the `Linking` subscription every render.
const isValidDeepLink = (url: string): boolean =>
    parseDeeplink(url) !== null ||
    isUnsupportedChainLink(url) ||
    unsupportedActionChainOf(url) !== undefined ||
    addressCandidatesOf(url) !== undefined

export const useDeepLink = (): UseDeepLinkResult => {
    const { errorToast, infoToast } = useToast()
    const { setSelectedAccountId } = useSelectedAccountId()
    // Compared through the chain's codec: an EIP-55 address differs in case
    // from the same account's stored form. A link naming an address outside
    // the wallet leaves the selection alone.
    const findLinkedAccount = (chainId: ChainId, address: string) =>
        findAccountByAddressOn(getAllAccounts(), chainId, address)
    const selectAccountByAddress = (chainId: ChainId, address: string) => {
        const account = findLinkedAccount(chainId, address)
        if (account) setSelectedAccountId(account.id)
    }
    const swapChainOf = useSwapChainResolver()
    const queryClient = useQueryClient()
    const nftScope = useSelectedScope(useCapableChainId('nft'))
    const setSwapAccountId = useSwapsStore(state => state.setAccountId)
    // Fund's provider redirects back with the address it delivered to, on
    // whichever chain the purchase was for.
    const selectAccountByAnyChainAddress = (address: string) => {
        const account = findAccountByAnyChainAddress(getAllAccounts(), address)
        if (account) setSelectedAccountId(account.id)
    }
    const { t } = useLanguage()
    const { requestByType } = useBottomSheetStore()
    const { showSignRequest } = usePendingSignaturesSheet()
    const isPeraCardEnabled = useIsPeraCardEnabled()
    const isGiftCardsEnabled = useIsGiftCardsEnabled()
    const isCloudBackupAvailable = useIsCloudBackupAvailable()
    const isAllowed = useCapabilityCheck()
    const { resolve: resolveSender, pick: pickSender } =
        useSendAccountResolver()
    const enableChain = useEnableChain()

    // A capability that's off refuses the link before any screen opens.
    const refusalOf = (link: AppDeeplink): Maybe<LinkRefusal> => {
        if (isDevLocaleTourDeeplink(link) || isDevE2eFixtureDeeplink(link)) {
            return undefined
        }
        const mismatched = linkNetworkMismatchOf(
            link,
            chainId => getSelectedScope(chainId).networkId,
        )
        if (mismatched) return { kind: 'network-mismatch', target: mismatched }
        // CARDS, SELL and CLOUD_BACKUP gate on flag hooks that already fold in
        // their capability.
        if (link.type === DeeplinkType.CARDS) {
            return isPeraCardEnabled ? undefined : { kind: 'unavailable' }
        }
        if (link.type === DeeplinkType.SELL) {
            return isGiftCardsEnabled ? undefined : { kind: 'unavailable' }
        }
        if (link.type === DeeplinkType.CLOUD_BACKUP) {
            return isCloudBackupAvailable ? undefined : { kind: 'unavailable' }
        }
        const unsupportedChainId = unsupportedLinkChainOf(link)
        if (unsupportedChainId) {
            return { kind: 'unsupported-on-chain', chainId: unsupportedChainId }
        }
        // The kill switch for a chain's name lookups covers links as well as forms.
        if (
            link.type === DeeplinkType.TRANSFER &&
            link.receiverName !== undefined &&
            !isAllowed({
                chain: {
                    chainId: link.target.chainId,
                    capability: 'nameService',
                },
            })
        ) {
            return {
                kind: 'unsupported-on-chain',
                chainId: link.target.chainId,
            }
        }
        const requirement = capabilityRequirementForDeeplink(link)
        if (!requirement || isAllowed(requirement)) return undefined
        if (requirement.chain && !isAllowed({ chain: requirement.chain })) {
            return {
                kind: 'unsupported-on-chain',
                chainId: requirement.chain.chainId,
            }
        }
        return { kind: 'unavailable' }
    }

    const recoverAddress = useRecoverAddressDeeplink()
    const openSendFunds = useSendFundsDeeplink()
    const submitChainAction = useChainActionDeeplink()
    const openBrowser = useBrowserDeeplink()
    const openDiscoverPath = useDiscoverPathDeeplink()
    const openPassphraseBackup = usePassphraseBackupDeeplink()
    const handlePeraWebImport = usePeraWebImportDeeplink()
    const optInAsset = useAssetOptInDeeplink()
    const showError = useDeeplinkErrorHandler()
    const resolveLinkRecipient = useLinkRecipientResolver()
    const runLocaleTourStep = useLocaleTourDeeplink()
    const applyE2eFixture = useE2eFixtureDeeplink()
    const connectWalletConnect = useWalletConnectDeeplink()

    /**
     * Runs a sheet-opening handler WITHOUT awaiting it. Sheets render at the app
     * root and the QR scanner is a native `<Modal>` above it that only the trailing
     * `onSuccess?.()` dismisses, so awaiting pins the camera over UI the user cannot
     * reach. WalletConnect is the one exception: the scanner observes its outcome to re-arm.
     */
    const dispatchDetached = (
        run: Promise<unknown>,
        parsedType: string,
    ): void => {
        void run.catch(error => {
            logger.error(error as Error, { type: parsedType })
            showError({
                variant: 'generic',
                parsedType,
                error,
            })
        })
    }

    const handleDeepLinkImpl: HandleDeepLink = async (
        url: string,
        replaceCurrentScreen: boolean = false,
        source: LinkSource,
        onError?: () => void,
        onSuccess?: () => void,
        onConnectionError?: () => void,
        entry: LinkEntry = linkEntryOf(source),
    ) => {
        let parsedData: ReturnType<typeof parseDeeplink> = null
        // False once a handler ignored the link or already showed its error.
        let hasOpened = true

        const reportEntry = (type: DeeplinkType) => {
            // A page inside the app is not a way into it, and could repeat it.
            if (entry === 'web_page') return
            track('app_entry', {
                entry_point: entry,
                target: entryTargetOf(type),
            })
        }

        const refuse = (
            type: string,
            refusal: LinkRefusal = { kind: 'unavailable' },
        ) => {
            clearEntryPoint()
            logger.warn('Refused deeplink', { type, reason: refusal.kind })
            // A notification refusal stays silent, like the policy below.
            if (source !== 'notification') {
                if (refusal.kind === 'network-mismatch') {
                    showError({
                        variant: 'network-mismatch',
                        parsedType: type,
                        values: { network: networkNameOf(refusal.target) },
                    })
                } else if (refusal.kind === 'unsupported-on-chain') {
                    showError({
                        variant: 'unsupported-on-chain',
                        parsedType: type,
                        values: { chain: chainNameOf(refusal.chainId) },
                    })
                } else {
                    errorToast(
                        t('common.network_unavailable.title'),
                        t('common.network_unavailable.generic_body'),
                    )
                }
            }
            onError?.()
        }

        // A sender that could be on the link's chain but isn't yet is
        // enabled there first: the link starts a flow on that chain.
        const openSendFrom = (
            sender: WalletAccount,
            chainId: ChainId,
            prefill: SendFundsDeeplinkPrefill,
            parsedType: string,
        ) => {
            const open = (account: WalletAccount) => {
                // Checked again: the picker and enableChain settle later, and
                // a Send the user opened meanwhile must keep its sender.
                if (isRegisteredBottomSheetOpen('send-funds')) return
                setSelectedAccountId(account.id)
                openSendFunds({ ...prefill, chainId })
            }
            if (chainAccountOf(sender, chainId)) {
                open(sender)
                return
            }
            dispatchDetached(
                enableChain(sender.id, chainId, 'user').then(open, error => {
                    onError?.()
                    throw error
                }),
                parsedType,
            )
        }

        // False when the chain has no account that can send; the error is shown.
        const sendOn = (
            chainId: ChainId,
            prefill: SendFundsDeeplinkPrefill,
            parsedType: string,
            requestedSenderAddress?: string,
        ): boolean => {
            // An open Send reads the selected account live, so a link must not
            // pick or switch a sender under it.
            if (isRegisteredBottomSheetOpen('send-funds')) {
                hasOpened = false
                return true
            }
            const resolution = resolveSender(chainId, requestedSenderAddress)
            if (resolution.kind === 'none') {
                showError({
                    variant: 'no-account',
                    parsedType,
                    values: { chain: chainNameOf(chainId) },
                })
                onError?.()
                return false
            }
            if (resolution.kind === 'picker') {
                dispatchDetached(
                    pickSender(chainId, resolution.accounts).then(sender => {
                        if (sender) {
                            openSendFrom(sender, chainId, prefill, parsedType)
                        }
                    }),
                    parsedType,
                )
                return true
            }
            openSendFrom(resolution.account, chainId, prefill, parsedType)
            return true
        }

        const openAddressActions = (
            chainId: ChainId,
            address: string,
            label?: string,
        ) =>
            requestByType(
                'account-actions',
                { address, label, chainId },
                { enablePanDownToClose: true },
            )

        const pickAddressChain = async ({
            address,
            chainIds,
        }: AddressCandidates) => {
            const chainId = await requestByType<
                'deeplink-chain-selection',
                ChainId
            >(
                'deeplink-chain-selection',
                { chainIds },
                CHAIN_SELECTION_SHEET_OPTIONS,
            )
            if (chainId) await openAddressActions(chainId, address)
        }

        const openAssetDetail = (
            chainId: ChainId,
            address: string,
            assetRef: Optional<AssetRef>,
        ) => {
            selectAccountByAddress(chainId, address)
            navigateToScreen(replaceCurrentScreen, 'TabBar', {
                screen: 'Home',
                params: {
                    screen: 'AssetDetails',
                    params: {
                        assetId:
                            assetRef?.assetId ??
                            nativeAssetFor(chainId).assetId,
                        chainId,
                    },
                },
            })
        }

        try {
            parsedData = parseDeeplink(url)

            if (!parsedData) {
                const candidates = addressCandidatesOf(url)
                if (candidates) {
                    if (
                        source === 'notification' &&
                        !isNotificationAllowedDeeplinkType(
                            DeeplinkType.ADDRESS_ACTIONS,
                        )
                    ) {
                        onError?.()
                        return
                    }
                    // Detached: the picker is a root sheet the QR scanner would cover.
                    dispatchDetached(
                        pickAddressChain(candidates),
                        DeeplinkType.ADDRESS_ACTIONS,
                    )
                    reportEntry(DeeplinkType.ADDRESS_ACTIONS)
                    onSuccess?.()
                    return
                }
                if (isUnsupportedChainLink(url)) {
                    refuse('UNSUPPORTED_CHAIN_LINK')
                    return
                }
                const refusingChainId = unsupportedActionChainOf(url)
                if (refusingChainId) {
                    refuse('UNSUPPORTED_CHAIN_ACTION', {
                        kind: 'unsupported-on-chain',
                        chainId: refusingChainId,
                    })
                    return
                }
                // A recognized-but-unsupported Pera deeplink stays silent, like the QR
                // scanner re-arming on unknown codes; only input not aimed at Pera at
                // all surfaces the invalid-URL toast.
                if (!isPeraOwnedDeeplink(url)) {
                    errorToast(
                        t('errors.deeplink.invalid_url_title'),
                        t('errors.deeplink.invalid_url_body'),
                    )
                }
                onError?.()
                return
            }

            if (
                source === 'notification' &&
                !isNotificationAllowedDeeplinkType(parsedData.type)
            ) {
                logger.warn('Blocked notification deeplink', {
                    type: parsedData.type,
                })
                onError?.()
                return
            }

            const refusal = refusalOf(parsedData)
            if (refusal) {
                refuse(parsedData.type, refusal)
                return
            }

            if (isDevLocaleTourDeeplink(parsedData)) {
                await runLocaleTourStep(parsedData)
                onSuccess?.()
                return
            }

            if (isDevE2eFixtureDeeplink(parsedData)) {
                // In-app sources (QR, webview, banner, push) must never reset
                // wallet state. Any OS-level sender still gets through, which
                // is why the build gate, not this check, is the boundary.
                if (source !== 'deeplink') {
                    onError?.()
                    return
                }
                applyE2eFixture(parsedData)
                onSuccess?.()
                return
            }

            const flow = entryFlowOf(parsedData.type)
            if (flow) setEntryPoint(flow, entry)

            switch (parsedData.type) {
                case DeeplinkType.ADD_CONTACT: {
                    // AddContact lives inside the nested Contacts stack, so it
                    // must be targeted via its parent route — a bare
                    // 'AddContact' on the root navigator is a silent no-op.
                    navigateToScreen(replaceCurrentScreen, 'Contacts', {
                        screen: 'AddContact',
                        params: {
                            address: parsedData.address,
                            label: parsedData.label,
                            chainId: parsedData.target.chainId,
                        },
                    })
                    break
                }

                case DeeplinkType.EDIT_CONTACT: {
                    navigateToScreen(replaceCurrentScreen, 'Contacts', {
                        screen: 'EditContact',
                        params: {
                            address: parsedData.address,
                            label: parsedData.label,
                            chainId: parsedData.target.chainId,
                        },
                    })
                    break
                }

                case DeeplinkType.ADD_WATCH_ACCOUNT: {
                    navigateToScreen(replaceCurrentScreen, 'AddAccount', {
                        screen: 'WatchAccount',
                        params: { prefillAddress: parsedData.address },
                    })
                    break
                }

                case DeeplinkType.RECEIVER_ACCOUNT_SELECTION: {
                    // Native invokes this from inside the Send destination
                    // picker; as a top-level deeplink we open Send fresh.
                    if (
                        !sendOn(
                            parsedData.target.chainId,
                            { destination: parsedData.address },
                            parsedData.type,
                        )
                    ) {
                        return
                    }
                    break
                }

                case DeeplinkType.ADDRESS_ACTIONS: {
                    void openAddressActions(
                        parsedData.target.chainId,
                        parsedData.address,
                        parsedData.label,
                    )
                    break
                }

                case DeeplinkType.TRANSFER: {
                    const { chainId } = parsedData.target
                    const prefill: SendFundsDeeplinkPrefill = {
                        asset:
                            parsedData.assetRef ??
                            getChainDescriptor(chainId).nativeAsset.ref,
                        destination: parsedData.receiverAddress,
                        // Base units — InputScreen converts once the asset's
                        // `decimals` resolve.
                        amountBaseUnits: parsedData.amount,
                        note: parsedData.note ?? parsedData.chainData?.xnote,
                    }
                    const { receiverName, senderAddress, type } = parsedData
                    if (receiverName !== undefined) {
                        // Detached, like a sheet: the lookup and the on-chain
                        // check outlast the scanner. Send opens only on a
                        // verified address, so only then is it reported.
                        hasOpened = false
                        dispatchDetached(
                            resolveLinkRecipient({
                                scope: getSelectedScope(chainId),
                                name: receiverName,
                                parsedType: type,
                            }).then(destination => {
                                if (destination === undefined) {
                                    onError?.()
                                    return
                                }
                                hasOpened = true
                                const isSent = sendOn(
                                    chainId,
                                    { ...prefill, destination },
                                    type,
                                    senderAddress,
                                )
                                if (isSent && hasOpened) reportEntry(type)
                            }),
                            type,
                        )
                        break
                    }
                    if (!sendOn(chainId, prefill, type, senderAddress)) return
                    break
                }

                case DeeplinkType.CHAIN_ACTION: {
                    hasOpened = await submitChainAction(parsedData)
                    break
                }

                case DeeplinkType.RECOVER_ADDRESS: {
                    hasOpened = await recoverAddress({
                        mnemonic: parsedData.mnemonic,
                        source,
                        replaceCurrentScreen,
                    })
                    break
                }

                case DeeplinkType.WALLET_CONNECT: {
                    // The handler surfaces its own errors; a false return
                    // means one of the failure callbacks already fired.
                    const paired = await connectWalletConnect({
                        data: parsedData,
                        source,
                        onError,
                        onConnectionError,
                    })
                    if (!paired) {
                        return
                    }
                    break
                }

                case DeeplinkType.ASSET_OPT_IN: {
                    // A bare `assetId` link carries no account, so the handler prompts
                    // for one. It owns its own confirm, execution and toasts, so nothing
                    // needs observing; detached because it awaits its own sheets.
                    dispatchDetached(
                        optInAsset({
                            chainId: parsedData.target.chainId,
                            assetId: parsedData.assetRef.assetId,
                            address: parsedData.address,
                        }),
                        parsedData.type,
                    )
                    break
                }

                case DeeplinkType.ASSET_DETAIL:
                case DeeplinkType.ASSET_TRANSACTIONS: {
                    openAssetDetail(
                        parsedData.target.chainId,
                        parsedData.address,
                        parsedData.assetRef,
                    )
                    break
                }

                case DeeplinkType.TRANSACTION_DETAIL: {
                    const { chainId } = parsedData.target
                    const account = findLinkedAccount(
                        chainId,
                        parsedData.address,
                    )
                    // The stored address, not the link's: History reads from it.
                    const accountAddress = account
                        ? chainAccountOf(account, chainId)?.address
                        : undefined
                    if (
                        !account ||
                        !accountAddress ||
                        !isAllowed({
                            chain: { chainId, capability: 'history' },
                        })
                    ) {
                        openAssetDetail(
                            chainId,
                            parsedData.address,
                            parsedData.assetRef,
                        )
                        break
                    }
                    setSelectedAccountId(account.id)
                    const params = {
                        scope: getSelectedScope(chainId),
                        transactionId: parsedData.transactionId,
                        accountAddress,
                    }
                    // `navigate` would reuse an open TransactionDetails and swap its params,
                    // which breaks the screen when the other chain's detail hook differs.
                    if (replaceCurrentScreen) {
                        navigateToScreen(true, 'TransactionDetails', params)
                    } else {
                        pushScreen('TransactionDetails', params)
                    }
                    break
                }

                case DeeplinkType.SCAN: {
                    if (
                        useScannerRequestStore.getState().openScannerCount > 0
                    ) {
                        break
                    }
                    navigateHome(replaceCurrentScreen)
                    useScannerRequestStore.getState().requestScanner()
                    break
                }

                case DeeplinkType.CLOUD_BACKUP: {
                    // The stack picks intro, setup or overview on its own.
                    navigateToScreen(replaceCurrentScreen, 'Settings', {
                        screen: 'CloudBackupSettings',
                    })
                    break
                }

                case DeeplinkType.PORTFOLIO: {
                    navigateHome(replaceCurrentScreen)
                    useAccountDrawerRequestStore
                        .getState()
                        .requestAccountDrawer()
                    break
                }

                case DeeplinkType.INBOX:
                case DeeplinkType.NOTIFICATIONS: {
                    navigateToScreen(replaceCurrentScreen, 'Messages', {
                        screen: 'MessagesHome',
                        params: {
                            initialTab:
                                parsedData.type === DeeplinkType.INBOX
                                    ? 'Inbox'
                                    : 'Notifications',
                        },
                    })
                    break
                }

                case DeeplinkType.PASSPHRASE_BACKUP: {
                    await openPassphraseBackup(replaceCurrentScreen)
                    break
                }

                case DeeplinkType.NFT_DETAIL: {
                    // The detail screen reads the selected account, so hand
                    // the selection to the holder first.
                    const { assetId } = parsedData.assetRef
                    const holder = await resolveAssetHolderAddress(
                        queryClient,
                        assetId,
                        nftScope,
                    )
                    if (holder) {
                        selectAccountByAddress(
                            parsedData.target.chainId,
                            holder,
                        )
                    }
                    navigateToScreen(replaceCurrentScreen, 'TabBar', {
                        screen: 'Home',
                        params: {
                            screen: 'CollectibleDetails',
                            params: { assetId },
                        },
                    })
                    break
                }

                case DeeplinkType.ASSET_INBOX: {
                    const account = findLinkedAccount(
                        parsedData.target.chainId,
                        parsedData.address,
                    )
                    // The inbox lists one of the wallet's own accounts.
                    if (!account) {
                        hasOpened = false
                        break
                    }
                    navigateToScreen(false, 'Messages', {
                        screen: 'AssetTransferRequests',
                        params: { accountId: account.id },
                    })
                    break
                }

                case DeeplinkType.INTERNAL_BROWSER:
                case DeeplinkType.DISCOVER_BROWSER: {
                    if (
                        !openBrowser({
                            url: parsedData.url,
                            sourceUrl: parsedData.sourceUrl,
                            onError,
                        })
                    ) {
                        return
                    }
                    break
                }

                case DeeplinkType.DISCOVER_PATH: {
                    if (
                        !openDiscoverPath({
                            path: parsedData.path,
                            sourceUrl: parsedData.sourceUrl,
                            replaceCurrentScreen,
                            onError,
                        })
                    ) {
                        return
                    }
                    break
                }

                case DeeplinkType.CARDS: {
                    hasOpened = openCardsDeeplink(
                        parsedData.path,
                        replaceCurrentScreen,
                    )
                    break
                }

                case DeeplinkType.STAKING: {
                    navigateToScreen(replaceCurrentScreen, 'Staking', {
                        path: parsedData.path,
                    })
                    break
                }

                case DeeplinkType.SWAP: {
                    // The swap runs on the account's chain, so the wallet-wide
                    // check above isn't enough: the target account must have one.
                    const target =
                        (parsedData.address &&
                            findLinkedAccount(
                                parsedData.target.chainId,
                                parsedData.address,
                            )) ||
                        getSelectedAccount()
                    if (!target || swapChainOf(target) === undefined) {
                        refuse(parsedData.type)
                        return
                    }
                    setSelectedAccountId(target.id)
                    setSwapAccountId(target.id)
                    navigateToScreen(replaceCurrentScreen, 'TabBar', {
                        screen: 'Swap',
                        params: {
                            assetIn: parsedData.assetInRef,
                            assetOut: parsedData.assetOutRef,
                        },
                    })
                    break
                }

                case DeeplinkType.BUY: {
                    if (parsedData.address) {
                        selectAccountByAnyChainAddress(parsedData.address)
                    }
                    navigateToScreen(replaceCurrentScreen, 'TabBar', {
                        screen: 'Fund',
                    })
                    break
                }

                case DeeplinkType.SELL: {
                    // The same Bidali sheet and gate as the Menu's "Buy Gift Card"
                    // button, inheriting its bidaliProvider JS bridge wiring.
                    if (parsedData.address) {
                        selectAccountByAddress(
                            parsedData.target.chainId,
                            parsedData.address,
                        )
                    }
                    void requestByType('bidali', {}, BIDALI_SHEET_OPTIONS)
                    break
                }

                case DeeplinkType.ACCOUNT_DETAIL: {
                    selectAccountByAddress(
                        parsedData.target.chainId,
                        parsedData.address,
                    )
                    if (parsedData.tab === 'history') {
                        useAccountTabRequestStore
                            .getState()
                            .requestAccountTab('History')
                    }
                    navigateToScreen(replaceCurrentScreen, 'TabBar', {
                        screen: 'Home',
                        params: { screen: 'AccountDetails' },
                    })
                    break
                }

                case DeeplinkType.SHARED_ACCOUNT_IMPORT: {
                    navigateToScreen(replaceCurrentScreen, 'Multisig', {
                        screen: 'ImportSharedAccount',
                        params: {
                            address: parsedData.address,
                            chainId: parsedData.target.chainId,
                        },
                    })
                    break
                }

                case DeeplinkType.SIGN_REQUEST: {
                    if (!showSignRequest(parsedData.signRequestId)) {
                        hasOpened = false
                        infoToast(
                            t('multisig.pending_signatures.request_open_title'),
                            t('multisig.pending_signatures.request_open_body'),
                        )
                    }
                    break
                }

                case DeeplinkType.PERA_WEB_IMPORT: {
                    hasOpened = handlePeraWebImport({
                        data: parsedData,
                        source,
                        replaceCurrentScreen,
                    })
                    break
                }

                case DeeplinkType.LIQUID_AUTH: {
                    if (parsedData.variant === 'fido') {
                        // A FIDO request derives its P256 key from the HD root, so
                        // without an HD account register has nothing to derive from and
                        // assert nothing to sign with. Explain rather than dead-end in the OS flow.
                        const hasHDWallet = getAllAccounts().some(
                            account => hdIndexOf(account) !== undefined,
                        )
                        if (!hasHDWallet) {
                            void requestByType('passkey-hd-wallet-required', {})
                            // Close the QR scanner (when present) so the sheet,
                            // rendered at the root, becomes visible.
                            onError?.()
                            return
                        }

                        // The credential provider is configured `strongOrCredential`, so
                        // any enrolled lock works; only a device with no screen lock
                        // dead-ends (register saves an unprotected key, assert can't prompt).
                        const securityLevel = await getBiometricSecurityLevel()
                        if (!hasStrongBiometricOrCredential(securityLevel)) {
                            void requestByType('passkey-biometric-required', {})
                            // Close the QR scanner (when present) so the sheet,
                            // rendered at the root, becomes visible.
                            onError?.()
                            return
                        }

                        // Hand the fido:// URL back to the OS: iOS routes it to the
                        // AutoFill Credential Provider extension, Android to the Credential Manager.
                        try {
                            // oxlint-disable-next-line pera/no-unvalidated-open-url -- parsed fido: deeplink, native only
                            await Linking.openURL(parsedData.url)
                        } catch {
                            // RN puts the URL in the openURL rejection message, and a
                            // FIDO link is the handshake secret.
                            logger.error('Failed to open FIDO URL')
                            errorToast(
                                t('errors.deeplink.invalid_url_title'),
                                t('errors.deeplink.invalid_url_body'),
                            )
                            onError?.()
                            return
                        }
                    } else {
                        // TODO(liquid-auth): wire the comms-protocol handler here.
                        hasOpened = false
                        logger.info('liquid:// deeplink received')
                        infoToast(
                            t(
                                'settings.passkeys.liquid_protocol_placeholder_title',
                            ),
                            t(
                                'settings.passkeys.liquid_protocol_placeholder_body',
                            ),
                        )
                    }
                    break
                }

                case DeeplinkType.HOME:
                default: {
                    navigateHome(replaceCurrentScreen)
                    break
                }
            }

            if (hasOpened) reportEntry(parsedData.type)
            else clearEntryPoint()
            onSuccess?.()
        } catch (error) {
            clearEntryPoint()
            // Never log the raw `url`: a PERA_WEB_IMPORT payload carries the secretbox
            // `encryptionKey` and a RECOVER_ADDRESS payload a mnemonic. Log only the
            // parsed type; `showError` has no field that could carry the url either.
            logger.error(error as Error, { type: parsedData?.type })
            showError({
                variant: 'generic',
                parsedType: parsedData?.type,
                error,
            })
            onError?.()
        }
    }

    // Latest-ref: the impl closes over this render's hook values, the
    // returned wrapper stays identity-stable so listener effects don't
    // resubscribe on every render.
    const handleDeepLinkRef = useRef(handleDeepLinkImpl)
    handleDeepLinkRef.current = handleDeepLinkImpl
    const handleDeepLink = useCallback<HandleDeepLink>(
        (...args) => handleDeepLinkRef.current(...args),
        [],
    )

    // For callers with their own refusal UI (or none), so the dispatcher's toast never doubles it.
    const refusalOfRef = useRef(refusalOf)
    refusalOfRef.current = refusalOf
    const isDeepLinkAvailable = useCallback((url: string): boolean => {
        const parsed = parseDeeplink(url)
        if (!parsed) {
            return (
                !isUnsupportedChainLink(url) &&
                unsupportedActionChainOf(url) === undefined
            )
        }
        return refusalOfRef.current(parsed) === undefined
    }, [])

    return {
        isValidDeepLink,
        isDeepLinkAvailable,
        handleDeepLink,
        parseDeeplink,
        buildDeeplink,
    }
}
