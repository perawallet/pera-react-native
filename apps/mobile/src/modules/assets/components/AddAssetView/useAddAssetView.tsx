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

import { useCallback, useMemo, useState } from 'react'
import {
    useAccountHeldAssetsQuery,
    useAccountHoldingSources,
    useAccountsStore,
    useCanSignWith,
    chainAccountOf,
} from '@perawallet/wallet-core-accounts'
import {
    isAssetSearchUnavailableError,
    useAssetSearchAcrossScopesQuery,
    type ScopedAssetSearchResult,
} from '@perawallet/wallet-core-assets'
import {
    SignRequestProposedError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import {
    useSelectedScope,
    useSelectedScopes,
} from '@perawallet/wallet-core-chain-shared'
import { useAssetOptInMutation } from '@perawallet/wallet-core-transactions'
import type { FilterOption } from '@components/FilterSelection'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useNetworkStatus } from '@modules/network'
import {
    useCapableChainId,
    useCapableChainIds,
} from '@hooks/useCapableChainIds'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import { useToast } from '@hooks/useToast'
import { SEARCH_DEBOUNCE_TIME } from '@constants/ui'
import type { AddAssetContentVariant } from '@modules/assets/components/AddAssetContent'
import {
    isChainRefusedError,
    isDeviceAttestationRefusedError,
    isIntegrityRequiredError,
    useDebouncedValue,
    type Nullable,
    type Optional,
    type Maybe,
} from '@perawallet/wallet-core-shared'
import {
    assetRefKey,
    toScopeKey,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { toChainFilterOptions } from '../../utils/toChainFilterOptions'
import {
    addsWithoutOptIn,
    chainNameOf,
    resultKey,
    useAddAssetToken,
} from './useAddAssetToken'

type UseAddAssetViewOptions = {
    variant?: AddAssetContentVariant
    /** The chip the sheet opens on, null for All; the user can switch to another offered one. */
    chainId: Nullable<ChainId>
}

type UseAddAssetViewResult = {
    /** All, where offered, then one per account chain that can search assets; empty while there's nothing to pick. */
    chainOptions: FilterOption<Nullable<ChainId>>[]
    /** The chain search runs on; null searches every offered chain. */
    selectedChainId: Nullable<ChainId>
    handleSelectChain: (chainId: Nullable<ChainId>) => void
    searchQuery: string
    handleSearchChange: (text: string) => void
    searchPlaceholder: string
    results: ScopedAssetSearchResult[]
    /** The results span chains, so each row names its network. */
    showsNetwork: boolean
    isLoading: boolean
    isError: boolean
    isOffline: boolean
    isIntegrityBlocked: boolean
    isUnavailable: boolean
    /** Set when the backend refused every searched chain, or a guarded route refused this device's attestation: the default title is about BetaNet and custom nodes, which have no Pera services at all. */
    unavailableTitle: Optional<string>
    /** Set with `unavailableTitle`; a chip names its chain, except when a guarded route refused this device's attestation. Unset for a network with no Pera services, so the default copy shows. */
    unavailableBody: Optional<string>
    isFetchingNextPage: boolean
    hasNextPage: boolean
    fetchNextPage: () => void
    /** A chain's search failed while others' results show, so some may be missing. */
    isIncomplete: boolean
    isOptedIn: (result: ScopedAssetSearchResult) => boolean
    isOptingIn: (result: ScopedAssetSearchResult) => boolean
    /** Off: the row offers no add action. */
    canAdd: (result: ScopedAssetSearchResult) => boolean
    handleRequestAdd: (result: ScopedAssetSearchResult) => void
    /** On for a token added here that holds nothing: its check offers Remove. */
    canRemove: (result: ScopedAssetSearchResult) => boolean
    handleRequestRemove: (result: ScopedAssetSearchResult) => void
    t: (key: string, params?: Record<string, string | number>) => string
}

const withKey = (keys: ReadonlySet<string>, key: string): ReadonlySet<string> =>
    new Set(keys).add(key)

const withoutKey = (
    keys: ReadonlySet<string>,
    key: string,
): ReadonlySet<string> => {
    const next = new Set(keys)
    next.delete(key)
    return next
}

export const useAddAssetView = (
    options: UseAddAssetViewOptions,
): UseAddAssetViewResult => {
    const { t } = useLanguage()
    const hasCollectible = options.variant === 'collectible'
    const [optingInKeys, setOptingInKeys] = useState<ReadonlySet<string>>(
        new Set(),
    )
    const [recentlyOptedInKeys, setRecentlyOptedInKeys] = useState<
        ReadonlySet<string>
    >(new Set())
    // Undefined until the user picks a chip.
    const [pickedChainId, setPickedChainId] =
        useState<Maybe<ChainId>>(undefined)
    const [searchQuery, setSearchQuery] = useState('')
    const debouncedQuery = useDebouncedValue(searchQuery, SEARCH_DEBOUNCE_TIME)

    const selectedAccount = useAccountsStore(state =>
        state.getSelectedAccount(),
    )
    const holdingSources = useAccountHoldingSources(selectedAccount)
    // A chain without asset search would only ever show the unavailable state.
    const searchableChainIds = useCapableChainIds('assetSearch')
    const manageableChainIds = useCapableChainIds('manageAssets')
    // The account's own chains, as Home's chips are. The NFT sheet adds by
    // opting in, so it keeps to chains that can manage assets.
    const offeredChainIds = useMemo(() => {
        const accountChainIds = new Set(
            holdingSources.map(({ scope }) => scope.chainId),
        )
        return searchableChainIds.filter(
            chainId =>
                accountChainIds.has(chainId) &&
                (!hasCollectible || manageableChainIds.includes(chainId)),
        )
    }, [holdingSources, hasCollectible, searchableChainIds, manageableChainIds])
    const isAllOffered = !hasCollectible && offeredChainIds.length > 1
    const chainOptions = useMemo(
        () =>
            toChainFilterOptions(offeredChainIds, {
                allLabel: hasCollectible
                    ? undefined
                    : t('account_details.assets.network_filter_all'),
                testIDPrefix: 'add_asset_network_filter',
            }),
        [offeredChainIds, hasCollectible, t],
    )
    // Derived, never written back: a picked or opening chip that stops being
    // offered falls back to All, or to the first offered chain without one.
    const wantedChainId =
        pickedChainId === undefined ? options.chainId : pickedChainId
    const selectedChainIdOf = (): Nullable<ChainId> => {
        if (wantedChainId !== null && offeredChainIds.includes(wantedChainId)) {
            return wantedChainId
        }
        if (isAllOffered) return null
        return offeredChainIds[0] ?? null
    }
    const selectedChainId = selectedChainIdOf()
    const searchedChainIds = useMemo(
        () => (selectedChainId === null ? offeredChainIds : [selectedChainId]),
        [selectedChainId, offeredChainIds],
    )
    const searchScopes = useSelectedScopes(searchedChainIds)

    const {
        results,
        isLoading,
        isError,
        error,
        isUnavailable: isKnownUnavailable,
        unavailableReasons: knownReasons,
        isPaused,
        isFetchingNextPage,
        hasNextPage,
        fetchNextPage,
        isIncomplete,
    } = useAssetSearchAcrossScopesQuery(debouncedQuery, searchScopes, {
        hasCollectible,
    })
    const { hasInternet } = useNetworkStatus()
    const isOffline = isPaused || (isError && !hasInternet)
    const failedUnavailable =
        isError && isAssetSearchUnavailableError(error) ? error : undefined
    const isSearchUnavailable =
        isKnownUnavailable || failedUnavailable !== undefined
    const unavailableReasonsOf = () => {
        if (isKnownUnavailable) return knownReasons
        return failedUnavailable ? [failedUnavailable] : []
    }
    const unavailableReasons = unavailableReasonsOf()
    const isUnavailableOnDevice =
        isError && isDeviceAttestationRefusedError(error)
    // A missing Pera service (BetaNet, a custom node) says nothing about the
    // chain being listed, so only a backend refusal gets the not-listed copy.
    const isNotListed =
        unavailableReasons.length > 0 &&
        unavailableReasons.every(isChainRefusedError)
    // The list shows skeletons only while it's empty, so this turns a "No
    // assets found" flash into skeletons; rows already shown stay up. Clearing
    // goes back to the list fetched for the empty query.
    const isDebouncingTypedQuery =
        searchQuery.length > 0 && searchQuery !== debouncedQuery

    // Adding runs through one chain's opt-in mutation, so All adds on its
    // first chain that can manage assets.
    const addChainId =
        selectedChainId ??
        offeredChainIds.find(chainId => manageableChainIds.includes(chainId)) ??
        null
    const canManageAssets =
        addChainId !== null && manageableChainIds.includes(addChainId)
    const fallbackChainId = useCapableChainId('assetSearch')
    const addScope = useSelectedScope(addChainId ?? fallbackChainId)
    const selectedAddress = selectedAccount
        ? chainAccountOf(selectedAccount, addScope.chainId)?.address
        : undefined
    // Opting in is a transaction, so a chain whose authority isn't held can't add.
    const canSignOptIn = useCanSignWith(selectedAccount, addScope.chainId)
    const { optIn } = useAssetOptInMutation(addScope)
    const { showToast } = useToast()
    const { showError } = useErrorToast()
    const { playSuccess, handleSubmitError } = useTransactionOutcomeHaptics()
    const { requestByType } = useBottomSheet()

    const {
        canAddToken,
        canRemoveToken,
        isTokenPending,
        isTokenAdded,
        handleAddToken,
        handleRemoveToken,
    } = useAddAssetToken(selectedAccount, holdingSources)

    // Every chain the account is on, not just the searched ones, so picking a
    // chip doesn't start a new read.
    const { heldAssets } = useAccountHeldAssetsQuery(holdingSources)
    const optedInKeys = useMemo(() => {
        const keys = new Set(recentlyOptedInKeys)
        for (const { scope, assetId } of heldAssets) {
            keys.add(assetRefKey({ chainId: scope.chainId, assetId }))
        }
        return keys
    }, [heldAssets, recentlyOptedInKeys])

    const isOptedIn = useCallback(
        (result: ScopedAssetSearchResult) =>
            optedInKeys.has(resultKey(result)) || isTokenAdded(result),
        [optedInKeys, isTokenAdded],
    )
    const isOptingIn = useCallback(
        (result: ScopedAssetSearchResult) =>
            optingInKeys.has(resultKey(result)) || isTokenPending(result),
        [optingInKeys, isTokenPending],
    )
    const addScopeKey = toScopeKey(addScope)
    const canAdd = useCallback(
        (result: ScopedAssetSearchResult) =>
            addsWithoutOptIn(result.scope.chainId)
                ? canAddToken(result)
                : canManageAssets &&
                  canSignOptIn &&
                  toScopeKey(result.scope) === addScopeKey,
        [canAddToken, canManageAssets, canSignOptIn, addScopeKey],
    )

    const handleRequestAdd = useCallback(
        async (result: ScopedAssetSearchResult) => {
            if (addsWithoutOptIn(result.scope.chainId)) {
                await handleAddToken(result)
                return
            }
            const key = resultKey(result)
            const sender = selectedAddress
            if (!sender || !canAdd(result) || optingInKeys.has(key)) return
            const { assetId, unitName, name } = result.asset

            const maxFee = await requestByType<'asset-opt-in', bigint>(
                'asset-opt-in',
                { assetId, accountAddress: sender, scope: addScope },
                {
                    size: 'auto',
                    enablePanDownToClose: true,
                    autoCreateContainer: false,
                },
            )
            if (maxFee === undefined) return

            const assetDisplayName = unitName ?? name ?? null
            setOptingInKeys(prev => withKey(prev, key))

            try {
                await optIn({
                    sender,
                    assetId: BigInt(assetId),
                    maxFee,
                })
                setRecentlyOptedInKeys(prev => withKey(prev, key))
                playSuccess()
                showToast({
                    title: t('add_asset.opt_in.success_title'),
                    body: assetDisplayName
                        ? t('add_asset.opt_in.success_body', {
                              assetName: assetDisplayName,
                          })
                        : t('add_asset.opt_in.success_body_generic'),
                    type: 'success',
                })
            } catch (err) {
                if (
                    err instanceof UserRejectedSigningError ||
                    err instanceof SignRequestProposedError
                ) {
                    return
                }
                handleSubmitError(err)
                showError(err, t('add_asset.opt_in.failed_title'))
            } finally {
                setOptingInKeys(prev => withoutKey(prev, key))
            }
        },
        [
            handleAddToken,
            selectedAddress,
            canAdd,
            optingInKeys,
            addScope,
            requestByType,
            optIn,
            showToast,
            t,
            showError,
            playSuccess,
            handleSubmitError,
        ],
    )

    const requestAdd = useCallback(
        (result: ScopedAssetSearchResult) => void handleRequestAdd(result),
        [handleRequestAdd],
    )
    const requestRemove = useCallback(
        (result: ScopedAssetSearchResult) => void handleRemoveToken(result),
        [handleRemoveToken],
    )

    // "Asset ID" is Algorand's word; an EVM token is found by its contract.
    const searchPlaceholderOf = (): string => {
        if (hasCollectible) return t('add_asset.collectible_search_placeholder')
        const localCount = searchedChainIds.filter(addsWithoutOptIn).length
        if (localCount === 0) return t('add_asset.search_placeholder')
        if (localCount === searchedChainIds.length) {
            return t('add_asset.search_placeholder_evm')
        }
        return t('add_asset.search_placeholder_all')
    }

    const unavailableTitleOf = () => {
        if (isUnavailableOnDevice) return t('common.error.title')
        return isNotListed ? t('add_asset.not_listed.title') : undefined
    }

    const unavailableBodyOf = () => {
        if (isUnavailableOnDevice) return t('common.error.body')
        if (!isNotListed) return undefined
        if (selectedChainId === null) return t('add_asset.not_listed.body_all')
        return t('add_asset.not_listed.body', {
            chain: chainNameOf(selectedChainId),
        })
    }

    return {
        chainOptions,
        selectedChainId,
        handleSelectChain: setPickedChainId,
        searchQuery,
        handleSearchChange: setSearchQuery,
        searchPlaceholder: searchPlaceholderOf(),
        results,
        showsNetwork: selectedChainId === null && offeredChainIds.length > 1,
        // Typing on an unavailable chain asks nothing, so nothing loads.
        isLoading:
            !isSearchUnavailable && (isLoading || isDebouncingTypedQuery),
        isError,
        isOffline,
        isIntegrityBlocked: isError && isIntegrityRequiredError(error),
        isUnavailable:
            offeredChainIds.length === 0 ||
            isSearchUnavailable ||
            isUnavailableOnDevice,
        unavailableTitle: unavailableTitleOf(),
        unavailableBody: unavailableBodyOf(),
        isFetchingNextPage,
        hasNextPage,
        fetchNextPage,
        isIncomplete,
        isOptedIn,
        isOptingIn,
        canAdd,
        handleRequestAdd: requestAdd,
        canRemove: canRemoveToken,
        handleRequestRemove: requestRemove,
        t,
    }
}

export { resultKey }
export type { UseAddAssetViewResult }
