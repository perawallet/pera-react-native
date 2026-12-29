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
    i18nKey,
    isEvmChainId,
    type EvmChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    EVM_NFT_STANDARD_LABELS,
    parseEvmNftAssetId,
} from '@perawallet/wallet-core-chain-ethereum'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    extractDomain,
    resolveTotalSupply,
    type AssetAboutDisplay,
    type AssetDisplayParams,
    type AssetSupplyDisplay,
    type CollectibleDetailsDisplay,
} from '@modules/assets'
import type { ChainUi, ChainUiOverride } from '@modules/chain-ui'
import {
    EthereumAccountSection,
    useHasEthereumAccountSection,
} from './components/EthereumAccountSection'
import { EthereumRecordDetailBody } from './components/EthereumRecordDetailBody'
import { EthereumTransactionDetailBody } from './components/EthereumTransactionDetailBody'
import { EthereumTransactionPreviewRow } from './components/EthereumTransactionPreviewRow'
import { EthereumBatchTotalFee } from './components/EthereumBatchTotalFee'
import { EthereumBatchBalanceChange } from './components/EthereumBatchBalanceChange'
import { EthereumTransactionReviewBody } from './components/EthereumTransactionReviewBody'
import { EthereumSendFeeSection } from './components/EthereumSendFeeSection'
import { EVM_DERIVATION_PATH_HELP_KEY } from './derivation-path-help'
import { EVM_NATIVE_COIN_ABOUT } from './native-coin-about'

export const resolveEthereumAssetAbout = ({
    asset,
    scope,
    descriptor,
    isNativeAsset,
}: AssetDisplayParams): AssetAboutDisplay => {
    const url = isNativeAsset
        ? descriptor.explorer.homeUrl?.(scope.networkId)
        : descriptor.explorer.assetUrl(scope.networkId, asset.assetId)
    const nativeCoin =
        isNativeAsset && isEvmChainId(scope.chainId)
            ? EVM_NATIVE_COIN_ABOUT[scope.chainId]
            : undefined
    return {
        idLabelKey: isNativeAsset
            ? null
            : i18nKey('asset_details.collectible.contract'),
        urlLabelKey: i18nKey('asset_details.about.url'),
        explorerLink: url ? { url, label: extractDomain(url) } : null,
        descriptionKey: nativeCoin?.descriptionKey,
        websiteUrl: nativeCoin?.websiteUrl,
    }
}

export const resolveEthereumAssetSupply = (
    params: AssetDisplayParams,
): Nullable<AssetSupplyDisplay> => {
    // A native coin has no contract, so no total supply, and no source serves
    // its circulating supply: the row is left out rather than shown blank.
    if (params.isNativeAsset) return null
    return {
        ...resolveTotalSupply(params),
        infoBodyKey: i18nKey(
            'asset_details.markets.token_total_supply_info_body',
        ),
    }
}

// An EVM NFT's asset id is `{contract}/{tokenId}`: the row shows the token id
// alone, and the contract sits on the creator row above it.
export const ethereumCollectibleDetailsDisplay: CollectibleDetailsDisplay = {
    identityLabelKey: i18nKey('asset_details.collectible.token_id'),
    creatorLabelKey: i18nKey('asset_details.collectible.contract'),
    hasTotalSupply: false,
    explorerLabelKey: null,
    isIdentityLinked: false,
    identityOf: assetId => parseEvmNftAssetId(assetId)?.tokenId ?? assetId,
    standardLabels: EVM_NFT_STANDARD_LABELS,
}

// metro.config.js swaps this for the stub unless the baked CHAINS lists
// ethereum, which keeps viem out of an Algorand-only bundle.
export const ethereumChainUi: Optional<ChainUi> = {
    familyLabel: i18nKey('chain_families.evm'),
    addressCopiedTitle: i18nKey('common.address_copied.evm'),
    passphraseCompatibilityKey: i18nKey('view_passphrase.compatibility.evm'),
    derivationPathHelpKey: EVM_DERIVATION_PATH_HELP_KEY,
    transactionDetails: {
        ReviewBody: EthereumTransactionReviewBody,
        DetailBody: EthereumTransactionDetailBody,
        RecordDetailBody: EthereumRecordDetailBody,
        PreviewRow: EthereumTransactionPreviewRow,
        TotalFee: EthereumBatchTotalFee,
        BalanceChange: EthereumBatchBalanceChange,
    },
    sendConfirmation: {
        FeeSection: EthereumSendFeeSection,
    },
    assetDetails: {
        resolveAbout: resolveEthereumAssetAbout,
        resolveSupply: resolveEthereumAssetSupply,
    },
    collectibleDetails: ethereumCollectibleDetailsDisplay,
    accountOptions: {
        ExpandedSection: EthereumAccountSection,
        useHasExpandedSection: useHasEthereumAccountSection,
    },
    addressSearchPlaceholder: i18nKey('address_entry.search_placeholder_evm'),
    swapAssetSearchPlaceholder: i18nKey(
        'swap.asset_selection.search_placeholder_evm',
    ),
    wrongNetworkAddress: {
        titleKey: i18nKey('address_entry.wrong_network.title.evm'),
        bodyKey: i18nKey('address_entry.wrong_network.body.evm'),
        sendBodyKey: i18nKey('address_entry.wrong_network.send_body.evm'),
        sendOnNetworkBodyKey: i18nKey(
            'address_entry.wrong_network.send_body_on_network.evm',
        ),
    },
}

// A chain whose UI differs from the EVM family's adds its slots here, so
// metro's stub drops them along with the family's.
export const evmChainUiOverrides: Optional<
    Partial<Record<EvmChainId, ChainUiOverride>>
> = {}
