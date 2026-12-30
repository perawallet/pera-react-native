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

import type { ChainCapabilities } from '@perawallet/wallet-core-chain-contract'

export const fixtureCapabilityDefaults: ChainCapabilities = {
    send: true,
    receive: true,
    history: true,
    assets: true,
    pricing: true,
    messageSigning: true,
    dappConnect: true,
    customNetworks: true,
    watchAccounts: true,
    ledger: true,
    multisig: true,
    rekey: true,
    quantumAccounts: true,
    staking: true,
    swap: true,
    card: true,
    assetInbox: true,
    nameService: true,
    onramp: true,
    giftCards: true,
    discover: true,
    feeDelegation: true,
    liquidAuth: true,
    notifications: true,
    cloudBackup: true,
    mnemonicBackup: true,
    secureBackup: true,
    nft: true,
    manageAssets: true,
    privateKeys: true,
    contractDecoding: true,
    priceHistory: true,
    balanceHistory: true,
    assetSearch: true,
    assetFavorites: true,
    priceAlerts: true,
    csvExport: true,
    peraWebImport: true,
    tokenApprovals: true,
}
