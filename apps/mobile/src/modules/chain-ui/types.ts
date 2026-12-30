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

import type { ComponentType } from 'react'
import type { SvgProps } from 'react-native-svg'
import type {
    ChainFamily,
    ChainId,
    I18nKey,
    NetworkTier,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { WrongNetworkAddressCopy } from '@components/AddressSearchView'
import type { AccountOptionsDisplay } from '@modules/accounts'
import type {
    AssetDetailsDisplay,
    CollectibleDetailsDisplay,
} from '@modules/assets'
import type { WatchAccountCopy } from '@modules/onboarding'
import type { CustomNodeDisplay } from '@modules/settings'
import type { TransactionDisplay } from '@modules/signing'
import type { SendConfirmationDisplay } from '@modules/transactions'

export type ChainIconResolver = (
    chainId: ChainId,
) => Optional<ComponentType<SvgProps>>

/** An inline font glyph amounts draw for a native coin, with its screen-reader label. */
export type NativeAssetGlyph = { glyph: string; label: string }

/** Each slot's type belongs to its feature, which decides what a missing slot renders. */
export type ChainUi = {
    transactionDetails?: TransactionDisplay
    assetDetails?: AssetDetailsDisplay
    collectibleDetails?: CollectibleDetailsDisplay
    sendConfirmation?: SendConfirmationDisplay
    customNode?: CustomNodeDisplay
    /** The family's name where one address serves every chain in it, as on a contact. */
    familyLabel?: I18nKey
    /** Toast title when an address of this family is copied; the generic title when unset. */
    addressCopiedTitle?: I18nKey
    accountOptions?: AccountOptionsDisplay
    /** Used while this family alone can watch accounts; otherwise the watch flow names no chain. */
    watchAccountCopy?: WatchAccountCopy
    /** Unset, an address of this family entered elsewhere reads as a search miss. */
    wrongNetworkAddress?: WrongNetworkAddressCopy
    /** How the family's wallets import a recovery passphrase; unset, the other-wallets explainer skips the family. */
    passphraseCompatibilityKey?: I18nKey
    /** Replaces `passphraseCompatibilityKey` for a phrase of that many words. */
    passphraseCompatibilityKeyByWordCount?: Readonly<
        Partial<Record<number, I18nKey>>
    >
    /** What an account's derivation path is for in the family's wallets; unset, the other-wallets explainer shows no path. */
    derivationPathHelpKey?: I18nKey
    /** Unset, the address search uses neutral copy that names no address format. */
    addressSearchPlaceholder?: I18nKey
    /** Unset, the swap asset search uses copy that names every ID format. */
    swapAssetSearchPlaceholder?: I18nKey
    /** Where the family's projects apply to be listed; unset, its Discover dApp list ends without Apply. */
    discoverApplyUrl?: string
    /** Discover's directory is always asked for this tier's network; unset, the selected one. */
    discoverNetworkTier?: NetworkTier
}

/** The slots whose every reader holds a chain id, so one chain may replace its family's. */
export type ChainUiOverride = Pick<
    ChainUi,
    | 'assetDetails'
    | 'collectibleDetails'
    | 'sendConfirmation'
    | 'customNode'
    | 'accountOptions'
>

export type ChainUiRegistry = {
    families: Partial<Record<ChainFamily, ChainUi>>
    /** Keyed by family first, so a chain's slots only layer over its own family's. */
    chains: Partial<
        Record<ChainFamily, Partial<Record<ChainId, ChainUiOverride>>>
    >
}
