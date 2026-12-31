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

import type {
    ChainCapabilities,
    ChainCapability,
} from '@perawallet/wallet-core-chain-contract'

export const skeletonSupportedCapabilities: readonly ChainCapability[] = []

export const skeletonCapabilityDefaults: ChainCapabilities = {
    send: false,
    receive: false,
    history: false,
    assets: false,
    pricing: false,
    messageSigning: false,
    dappConnect: false,
    customNetworks: false,
    watchAccounts: false,
    ledger: false,
    multisig: false,
    rekey: false,
    quantumAccounts: false,
    staking: false,
    swap: false,
    card: false,
    assetInbox: false,
    nameService: false,
    onramp: false,
    giftCards: false,
    discover: false,
    feeDelegation: false,
    liquidAuth: false,
    notifications: false,
    cloudBackup: false,
    mnemonicBackup: false,
    secureBackup: false,
    nft: false,
    manageAssets: false,
    privateKeys: false,
    contractDecoding: false,
    priceHistory: false,
    balanceHistory: false,
    assetSearch: false,
    assetFavorites: false,
    priceAlerts: false,
    csvExport: false,
    peraWebImport: false,
    tokenApprovals: false,
}
