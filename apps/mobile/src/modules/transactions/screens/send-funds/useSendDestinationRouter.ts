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

import { bottomSheetNotifier } from '@components/core'
import { useSendFunds, useSendScope } from '@modules/transactions/hooks'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds'
import {
    canSignWith,
    findAccountByAddressOn,
    useAccountBalancesQuery,
    useAllAccounts,
    useOnChainAccountStateQuery,
} from '@perawallet/wallet-core-accounts'
import {
    useIsNativeAssetId,
    useAssetsQuery,
} from '@perawallet/wallet-core-assets'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { peraDeploymentOf } from '@perawallet/wallet-core-config'
import {
    sendFlowChainAdapters,
    transferChainAdapters,
} from '@perawallet/wallet-core-transactions'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCapability } from '@hooks/useCapability'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useRecipientPoisoningGate } from './useRecipientPoisoningGate'

/**
 * Given a chosen receiver address, decides the correct next send screen
 * (normal confirm / express / ARC-59 inbox) and navigates there. Shared by
 * the manual picker (`SelectDestinationScreen`) and the direct-navigation
 * path used when a deeplink already carries the destination, so the routing
 * rules live in exactly one place.
 *
 * Every receiver is first screened for address poisoning, which may ask the
 * user to confirm it. A receiver not known to hold the asset then needs an
 * on-chain opt-in lookup, so `resolveDestination` defers that case and the effect below
 * completes it once the query settles — `isResolvingDestination` is `true`
 * while screening and during the lookup so the caller can show a spinner
 * instead of the picker.
 */
export const useSendDestinationRouter = () => {
    const scope = useSendScope()
    // Opt-in routing (Express, ARC-59) lives on the send-flow adapter; a chain
    // without one lets any account receive any asset, so every send is plain.
    const requiresAssetOptIn = sendFlowChainAdapters.has(scope.chainId)
    const { selectedAssetId, setDestination, setSendMode } = useSendFunds()
    const isNativeAssetId = useIsNativeAssetId(scope)
    const accounts = useAllAccounts()
    const [pendingAddress, setPendingAddress] = useState<Nullable<string>>(null)

    const assetIDs = useMemo(
        () => (selectedAssetId ? [selectedAssetId] : []),
        [selectedAssetId],
    )
    const holdingFilters = useMemo(() => ({ assetIds: assetIDs }), [assetIDs])
    const { accountBalances, isPending: isBalancesPending } =
        useAccountBalancesQuery(accounts, scope, undefined, holdingFilters)
    const { data: assets, isFetched: isAssetFetched } = useAssetsQuery(
        scope,
        assetIDs,
    )
    const selectedAsset = useMemo(() => {
        if (!selectedAssetId) return undefined
        return assets.get(selectedAssetId)
    }, [selectedAssetId, assets])

    const navigation =
        useNavigation<StackNavigationProp<SendFundsStackParamList>>()

    const {
        data: receiverAccountInfo,
        isFetching: isCheckingOptIn,
        isSuccess: isReceiverQuerySuccess,
        isError: isReceiverQueryError,
        isPaused: isReceiverQueryPaused,
    } = useOnChainAccountStateQuery(pendingAddress ?? '', scope)

    const canUseAssetInbox = useCapability({
        chain: { chainId: scope.chainId, capability: 'assetInbox' },
    })
    const { errorToast } = useToast()
    const { t } = useLanguage()
    // The send flow is a sheet, and on web an app-level toast paints behind it.
    const sheetErrorToast = useCallback(
        (title: string, body: string) => {
            errorToast(title, body, {
                notifier: bottomSheetNotifier.current ?? undefined,
            })
        },
        [errorToast],
    )
    const { screenRecipient, isScreeningRecipient } =
        useRecipientPoisoningGate()
    // A second pick while the first awaits the warning would stack another
    // sheet, and cancelling it could clear the receiver the first one set.
    const isScreeningRef = useRef(false)

    // ARC-59 needs the router contract + Pera backend, which only exist on
    // Pera-backed networks. Block the route up front instead of landing the
    // user on a summary screen that can never load.
    const routeToInbox = useCallback(() => {
        if (!canUseAssetInbox || peraDeploymentOf(scope) === undefined) {
            sheetErrorToast(
                t('send_funds.destination.inbox_unavailable_title'),
                t('send_funds.destination.inbox_unavailable_body'),
            )
            return
        }
        setSendMode('sendAssetInbox')
        navigation.navigate('AssetInboxSendSummary')
    }, [canUseAssetInbox, scope, sheetErrorToast, t, setSendMode, navigation])

    useEffect(() => {
        if (!pendingAddress || !selectedAsset) return

        if (isReceiverQueryPaused) {
            setPendingAddress(null)
            sheetErrorToast(
                t('common.offline_mode'),
                t('common.offline_mode_description'),
            )
            return
        }

        // A receiver looked up before still has that answer while the new read
        // runs, and may have opted in or out since.
        if (isCheckingOptIn) return

        if (!receiverAccountInfo || !isReceiverQuerySuccess) {
            if (isReceiverQueryError) {
                setPendingAddress(null)
                sheetErrorToast(
                    t('send_funds.destination.error_title'),
                    t('send_funds.destination.error_body'),
                )
            }
            return
        }

        const isReceiverOptedIn = receiverAccountInfo.holdings.some(
            holding => holding.assetId === selectedAsset.assetId,
        )

        const receiver = findAccountByAddressOn(
            accounts,
            scope.chainId,
            pendingAddress,
        )

        if (isReceiverOptedIn) {
            setSendMode('normal')
            navigation.navigate('ConfirmTransaction')
        } else if (receiver && canSignWith(receiver, accounts, scope.chainId)) {
            // Express send: local account, we handle opt-in + transfer
            setSendMode('express')
            navigation.navigate('ExpressSend')
        } else {
            routeToInbox()
        }

        setPendingAddress(null)
    }, [
        pendingAddress,
        receiverAccountInfo,
        isReceiverQuerySuccess,
        isReceiverQueryError,
        isReceiverQueryPaused,
        isCheckingOptIn,
        sheetErrorToast,
        t,
        selectedAsset,
        accounts,
        scope.chainId,
        setSendMode,
        navigation,
        routeToInbox,
    ])

    const resolveDestination = useCallback(
        async (address: string) => {
            // A deeplink or another screen can prefill a receiver the picker
            // never validated, possibly one on another chain.
            if (!addressCodecs.get(scope.chainId).isValid(address)) {
                setDestination(undefined)
                sheetErrorToast(
                    t('send_funds.destination.invalid_address_title'),
                    t('send_funds.destination.invalid_address_body', {
                        chain: getChainDescriptor(scope.chainId).displayName,
                    }),
                )
                return
            }

            // Well-formed on every chain, so the codec accepts it.
            if (
                transferChainAdapters.get(scope.chainId).isZeroAddress(address)
            ) {
                setDestination(undefined)
                sheetErrorToast(
                    t('send_funds.destination.zero_address_title'),
                    t('send_funds.destination.zero_address_body', {
                        chain: getChainDescriptor(scope.chainId).displayName,
                    }),
                )
                return
            }

            if (isScreeningRef.current) return
            // Before any route, so every kind of send gets the same warning.
            isScreeningRef.current = true
            let isApproved: boolean
            try {
                isApproved = await screenRecipient(address)
            } finally {
                isScreeningRef.current = false
            }
            if (!isApproved) {
                setDestination(undefined)
                return
            }

            setDestination(address)

            // Native-asset sends, and every send on a chain without opt-in,
            // go through the normal flow
            if (
                !requiresAssetOptIn ||
                !selectedAsset?.assetId ||
                isNativeAssetId(selectedAsset.assetId)
            ) {
                setSendMode('normal')
                navigation.navigate('ConfirmTransaction')
                return
            }

            // Check if receiver already holds the asset (opted in)
            const receiverBalances = accountBalances.get(address)
            const isReceiverOptedIn = receiverBalances?.assetBalances.some(
                b => b.assetId === selectedAsset.assetId,
            )

            if (isReceiverOptedIn) {
                // Receiver already opted in — normal transfer
                setSendMode('normal')
                navigation.navigate('ConfirmTransaction')
                return
            }

            // Not in the stored holdings, which also read empty for an account
            // that has not synced: only the chain can say it is not opted in.
            setPendingAddress(address)
        },
        [
            requiresAssetOptIn,
            isNativeAssetId,
            selectedAsset,
            accountBalances,
            setSendMode,
            setDestination,
            navigation,
            scope.chainId,
            sheetErrorToast,
            t,
            screenRecipient,
        ],
    )

    // The asset query settled but the id resolved to nothing — the deeplink
    // named an ASA that isn't in the local DB (e.g. a payment request for a
    // token the user has never held). Terminal: callers must surface the
    // error state instead of waiting forever for `selectedAsset`.
    const isAssetUnavailable =
        !!selectedAssetId && isAssetFetched && !selectedAsset

    // Safe to route: the asset is known and the opt-in inputs are settled.
    // `accountBalances` is an empty Map while pending, so resolving before it
    // settles would read every local receiver as un-opted and misroute an
    // opted-in account to Express/ARC-59 (a deeplink resolves the instant this
    // mounts, so it hits that window nearly every time). ALGO needs neither
    // the asset lookup nor balances, so it's ready as soon as it resolves.
    const isReady =
        !!selectedAsset &&
        (!requiresAssetOptIn ||
            isNativeAssetId(selectedAsset.assetId) ||
            !isBalancesPending)

    return {
        selectedAsset,
        resolveDestination,
        // True while the receiver is screened, and while its opt-in status is
        // resolved on-chain; navigation for the latter happens in the effect
        // once it settles.
        isResolvingDestination: isCheckingOptIn || isScreeningRecipient,
        isReady,
        isAssetUnavailable,
    }
}
