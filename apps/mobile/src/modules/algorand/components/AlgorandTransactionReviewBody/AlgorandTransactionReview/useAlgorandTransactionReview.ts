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
import {
    classifyDisplayableTransaction,
    encodeAlgorandAddress,
    getAssetConfigType,
    type AlgorandTransactionKind,
    type AlgorandTransactionView,
    type AssetConfigType,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand/descriptor'
import {
    useFindAccountByAddress,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useSingleAssetDetailsQuery } from '@perawallet/wallet-core-assets'
import {
    i18nKey,
    type ChainScope,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import type { IconName } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import {
    useBalanceImpactSummary,
    type UseBalanceImpactSummaryResult,
} from '@modules/signing'
import { algorandTransactionIconName } from '@modules/algorand/icons'
import type { AssetRoleParams } from '../../AssetRoleRows'

export type AlgorandReviewTarget =
    | { kind: 'address'; address: string }
    | { kind: 'application'; applicationId: string }
    | { kind: 'asset'; label: string }

export type UseAlgorandTransactionReviewResult = {
    scope: ChainScope
    kind: AlgorandTransactionKind
    iconName: IconName
    title: string
    target: Optional<AlgorandReviewTarget>
    signingAccount: Nullable<WalletAccount>
    /** The expected balance impact, worked out from the transaction itself. */
    impact: UseBalanceImpactSummaryResult
    /** Set when the asset's roles are replaced; one left out is cleared for good. */
    newAssetRoles: Optional<AssetRoleParams>
}

const TITLE_KEYS: Record<AlgorandTransactionKind, I18nKey> = {
    payment: i18nKey('transactions.list_item.send'),
    'asset-transfer': i18nKey('transactions.list_item.send'),
    'asset-opt-in': i18nKey('transactions.list_item.opt_in'),
    'asset-opt-out': i18nKey('transactions.list_item.opt_out'),
    'asset-clawback': i18nKey('signing.review.title_clawback'),
    'asset-config': i18nKey('transactions.list_item.asset_config'),
    'asset-freeze': i18nKey('transactions.list_item.asset_freeze'),
    'key-registration': i18nKey('transactions.list_item.key_registration'),
    'app-call': i18nKey('transactions.list_item.app_call'),
    'state-proof': i18nKey('transactions.list_item.state_proof'),
    heartbeat: i18nKey('transactions.list_item.heartbeat'),
    unknown: i18nKey('transactions.list_item.default'),
}

const APP_CALL_TITLE_KEYS: Partial<Record<string, I18nKey>> = {
    clear: i18nKey('signing.review.title_app_clear'),
    update: i18nKey('signing.review.title_app_update'),
    delete: i18nKey('signing.review.title_app_delete'),
}

const ASSET_CONFIG_TITLE_KEYS: Record<AssetConfigType, I18nKey> = {
    create: i18nKey('signing.review.title_asset_create'),
    update: i18nKey('signing.review.title_asset_update'),
    destroy: i18nKey('signing.review.title_asset_destroy'),
}

const titleKeyOf = (
    kind: AlgorandTransactionKind,
    view: AlgorandTransactionView,
): I18nKey => {
    if (kind === 'asset-config') {
        return ASSET_CONFIG_TITLE_KEYS[getAssetConfigType(view)]
    }
    if (kind === 'asset-freeze') {
        return view.assetFreezeTransaction?.newFreezeStatus
            ? i18nKey('signing.review.title_asset_freeze')
            : i18nKey('signing.review.title_asset_unfreeze')
    }
    const { applicationId, onCompletion } = view.applicationTransaction ?? {}
    const appCallKey =
        kind === 'app-call' && applicationId && onCompletion
            ? APP_CALL_TITLE_KEYS[onCompletion]
            : undefined
    return appCallKey ?? TITLE_KEYS[kind]
}

export const useAlgorandTransactionReview = (
    view: AlgorandTransactionView,
): UseAlgorandTransactionReviewResult => {
    const { t } = useLanguage()
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const kind = classifyDisplayableTransaction(view)
    const impact = useBalanceImpactSummary()
    const authAddress = view.authAddr?.publicKey
        ? encodeAlgorandAddress(view.authAddr.publicKey)
        : view.sender
    const signingAccount = useFindAccountByAddress(authAddress, scope)
    // Id 0 creates an asset, so there is none to look up.
    const targetAssetId =
        (
            view.assetTransferTransaction ??
            view.assetConfigTransaction ??
            view.assetFreezeTransaction
        )?.assetId || undefined
    const assetId = targetAssetId?.toString() ?? ''
    const { data: asset } = useSingleAssetDetailsQuery(assetId, scope)

    const target = useMemo((): Optional<AlgorandReviewTarget> => {
        switch (kind) {
            case 'payment': {
                const receiver = view.paymentTransaction?.receiver
                return receiver
                    ? { kind: 'address', address: receiver }
                    : undefined
            }
            case 'asset-opt-in':
            case 'asset-opt-out':
            case 'asset-freeze': {
                return {
                    kind: 'asset',
                    label: asset?.unitName ?? asset?.name ?? assetId,
                }
            }
            case 'asset-config': {
                if (getAssetConfigType(view) === 'create') {
                    const params = view.assetConfigTransaction?.params
                    const label = params?.unitName || params?.name
                    return label ? { kind: 'asset', label } : undefined
                }
                return {
                    kind: 'asset',
                    label: asset?.unitName ?? asset?.name ?? assetId,
                }
            }
            case 'asset-transfer':
            case 'asset-clawback': {
                const receiver = view.assetTransferTransaction?.receiver
                return receiver
                    ? { kind: 'address', address: receiver }
                    : undefined
            }
            case 'app-call': {
                const applicationId =
                    view.applicationTransaction?.applicationId?.toString()
                return applicationId
                    ? { kind: 'application', applicationId }
                    : undefined
            }
            default: {
                return undefined
            }
        }
    }, [kind, view, asset, assetId])

    return {
        scope,
        kind,
        iconName: algorandTransactionIconName(kind),
        title: t(titleKeyOf(kind, view)),
        target,
        signingAccount: signingAccount ?? null,
        impact,
        newAssetRoles:
            kind === 'asset-config' && getAssetConfigType(view) === 'update'
                ? view.assetConfigTransaction?.params
                : undefined,
    }
}
