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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    ChainScope,
    I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'

/**
 * What a chain's section of the account options sheet receives. `scope` is the
 * row's chain at its selected network; `onClose` dismisses the sheet before a
 * flow navigates away.
 */
export type AccountChainSectionProps = {
    account: WalletAccount
    scope: ChainScope
    onClose: () => void
}

/** A family without this slot, or whose hook returns false, gets no chevron on its row. */
export type AccountOptionsDisplay = {
    ExpandedSection: ComponentType<AccountChainSectionProps>
    useHasExpandedSection: (props: AccountChainSectionProps) => boolean
    /** A short label under an enabled row's address saying what secures the account on this chain; unset or null shows none. */
    useSecurityLabel?: (props: AccountChainSectionProps) => Nullable<I18nKey>
}
