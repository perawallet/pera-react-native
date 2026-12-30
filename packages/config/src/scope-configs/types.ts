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
    ChainEndpoints,
    ChainScope,
    NetworkId,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import type { PeraService, PeraServices } from '../pera-services'

/** A value the build bakes, under its flat config key. */
export type ConfigField =
    | { env: string; kind: 'url' | 'text'; fallback: string }
    | { env: string; kind: 'urls'; maxUrls: number }
    | { env: string; kind: 'services'; allowed: readonly PeraService[] }

/** A fixed value, or the config field holding it. */
export type ConfigValueSource<Key extends string> = string | { field: Key }

export type NetworkConfigSource<Key extends string> = {
    endpoints: Readonly<Record<string, ConfigValueSource<Key>>>
    explorerUrl: ConfigValueSource<Key>
    dispenserUrl: ConfigValueSource<Key>
    params: Readonly<Record<string, ConfigValueSource<Key>>>
    deployment?: WalletMode
    peraServices: 'all' | 'none' | { field: Key }
    /** Whether a node the user saved is laid over this network. */
    isCustomNode?: true
}

export type ChainConfigSource<Key extends string> = {
    /** Whether Bidali and Baanx serve the chain. */
    hasPartnerServices: boolean
    /** What a saved node needs to be usable; empty for a chain that takes none. */
    customNodeFields: readonly string[]
    networks: Readonly<Record<NetworkId, NetworkConfigSource<Key>>>
}

/** One network's config. An empty string or list means the network has none. */
export type ChainConfig = {
    /** Node URLs by endpoint name, preferred first. */
    endpoints: ChainEndpoints
    explorerUrl: string
    dispenserUrl: string
    /** Whatever else the chain needs, by the names its package declares. */
    params: Readonly<Record<string, string>>
}

export type ScopeConfig = {
    scope: ChainScope
    chain: ChainConfig
    /** False while the build carries no URL for one of the endpoints. */
    isConfigured: boolean
    isCustomNode: boolean
    /** The deployment serving the scope's chain data; absent where none does. */
    deployment: WalletMode | undefined
    peraServices: PeraServices
    services: ReadonlySet<PeraService>
}
