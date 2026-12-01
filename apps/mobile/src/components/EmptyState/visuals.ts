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

import type { IconName } from '@components/core'
import type { EmptyViewIllustration } from '@components/EmptyView'
import PasskeyHeroLight from '@assets/icons/passkey-hero-light.svg'
import PasskeyHeroDark from '@assets/icons/passkey-hero-dark.svg'

export type EmptyStateVisualName =
    | 'accounts'
    | 'quantumAccounts'
    | 'ledgerAccounts'
    | 'sharedAccounts'
    | 'rekeyedAccounts'
    | 'assets'
    | 'nfts'
    | 'transactions'
    | 'cardTransactions'
    | 'purchases'
    | 'swaps'
    | 'search'
    | 'contacts'
    | 'inbox'
    | 'notifications'
    | 'connections'
    | 'walletConnect'
    | 'dapps'
    | 'favorites'
    | 'staking'
    | 'chart'
    | 'backup'
    | 'approvals'
    | 'passkeys'

export type EmptyStateVisualSource =
    | { icon: IconName }
    | { illustration: EmptyViewIllustration }

// The only place that decides which icon or illustration a visual name shows.
export const EMPTY_STATE_VISUALS: Record<
    EmptyStateVisualName,
    EmptyStateVisualSource
> = {
    accounts: { icon: 'wallet' },
    quantumAccounts: { icon: 'quantum' },
    ledgerAccounts: { icon: 'ledger' },
    sharedAccounts: { icon: 'people' },
    rekeyedAccounts: { icon: 'rekey' },
    assets: { icon: 'dollar' },
    nfts: { icon: 'grid-view' },
    transactions: { icon: 'text-document' },
    cardTransactions: { icon: 'card' },
    purchases: { icon: 'buy' },
    swaps: { icon: 'swap' },
    search: { icon: 'magnifying-glass' },
    contacts: { icon: 'contacts' },
    inbox: { icon: 'inbox' },
    notifications: { icon: 'bell' },
    connections: { icon: 'globe' },
    walletConnect: { icon: 'wallet-connect' },
    dapps: { icon: 'globe' },
    favorites: { icon: 'star' },
    staking: { icon: 'chart' },
    chart: { icon: 'chart' },
    backup: { icon: 'cloud-check' },
    approvals: { icon: 'shield-check' },
    passkeys: {
        illustration: { light: PasskeyHeroLight, dark: PasskeyHeroDark },
    },
}
