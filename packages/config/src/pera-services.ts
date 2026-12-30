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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { config } from './main'

/** Empty for a scope with no Pera deployment, never borrowed from another network. */
export type PeraServices = {
    backendUrl: string
    bidaliBaseUrl: string
    bidaliApiKey: string
    baanxBaseUrl: string
    baanxClientKey: string
    baanxTenantId: string
}

export const PERA_SERVICES = [
    'accounts',
    'assets',
    'prices',
    'history',
    'devices',
    'notifications',
    'blockFollowing',
    'nfts',
    'contracts',
    'simulations',
    'approvals',
    'tokenSearch',
] as const

export type PeraService = (typeof PERA_SERVICES)[number]

/**
 * Named so every scope row shares it, and `satisfies` fails the build if
 * `PeraServices` gains a field without a counterpart here.
 */
export const EMPTY_PERA_SERVICES = {
    backendUrl: '',
    bidaliBaseUrl: '',
    bidaliApiKey: '',
    baanxBaseUrl: '',
    baanxClientKey: '',
    baanxTenantId: '',
} satisfies PeraServices

/**
 * The two Pera deployments, keyed by the wallet mode that reaches each. A
 * deployment is a backend host, not a chain: it serves every chain of its
 * tier, so chain-agnostic requests (integrity, banners, notifications, fiat
 * rates) go to the wallet mode's deployment whatever network a chain is on.
 */
export const peraServicesByDeployment: Record<WalletMode, PeraServices> = {
    live: {
        backendUrl: config.mainnetBackendUrl,
        bidaliBaseUrl: config.mainnetBidaliBaseUrl,
        bidaliApiKey: config.mainnetBidaliApiKey,
        baanxBaseUrl: config.mainnetBaanxBaseUrl,
        baanxClientKey: config.mainnetBaanxClientKey,
        baanxTenantId: config.mainnetBaanxTenantId,
    },
    developer: {
        backendUrl: config.testnetBackendUrl,
        bidaliBaseUrl: config.testnetBidaliBaseUrl,
        bidaliApiKey: config.testnetBidaliApiKey,
        baanxBaseUrl: config.testnetBaanxBaseUrl,
        baanxClientKey: config.testnetBaanxClientKey,
        baanxTenantId: config.testnetBaanxTenantId,
    },
}
