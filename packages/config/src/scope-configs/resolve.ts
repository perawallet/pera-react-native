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
    ChainId,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { config } from '../main'
import {
    EMPTY_PERA_SERVICES,
    PERA_SERVICES,
    peraServicesByDeployment,
    type PeraService,
    type PeraServices,
} from '../pera-services'
import type { ConfigFieldKey } from './fields'
import { CHAIN_CONFIG_SOURCES } from './scope-configs.generated'
import type {
    ChainConfigSource,
    ConfigValueSource,
    NetworkConfigSource,
    ScopeConfig,
} from './types'

const read = (source: ConfigValueSource<ConfigFieldKey>): string | string[] =>
    typeof source === 'string' ? source : config[source.field]

// A list field reaches here only as an endpoint.
const readText = (source: ConfigValueSource<ConfigFieldKey>): string =>
    read(source) as string

const readUrls = (
    source: ConfigValueSource<ConfigFieldKey>,
): readonly string[] => {
    const value = read(source)
    if (Array.isArray(value)) return value
    return value ? [value] : []
}

const mapValues = <V, R>(
    record: Readonly<Record<string, V>>,
    value: (entry: V) => R,
): Record<string, R> =>
    Object.fromEntries(
        Object.entries(record).map(([name, entry]) => [name, value(entry)]),
    )

const servicesOf = ({
    deployment,
    peraServices,
}: NetworkConfigSource<ConfigFieldKey>): ReadonlySet<PeraService> => {
    if (deployment === undefined || peraServices === 'none') return new Set()
    return new Set(
        peraServices === 'all'
            ? PERA_SERVICES
            : (config[peraServices.field] as PeraService[]),
    )
}

const toScopeConfig = (
    scope: ChainScope,
    { hasPartnerServices }: ChainConfigSource<ConfigFieldKey>,
    source: NetworkConfigSource<ConfigFieldKey>,
): ScopeConfig => {
    const endpoints = mapValues(source.endpoints, readUrls)
    const services = servicesOf(source)
    // No services drops the deployment too: the query client refuses every
    // Pera request for such a scope, including requests that name no service.
    const deployment = services.size > 0 ? source.deployment : undefined
    const peraServicesOfDeployment = (): PeraServices => {
        if (deployment === undefined) return EMPTY_PERA_SERVICES
        const all = peraServicesByDeployment[deployment]
        return hasPartnerServices
            ? all
            : { ...EMPTY_PERA_SERVICES, backendUrl: all.backendUrl }
    }
    return {
        scope,
        chain: {
            endpoints,
            explorerUrl: readText(source.explorerUrl),
            dispenserUrl: readText(source.dispenserUrl),
            params: mapValues(source.params, readText),
        },
        isConfigured: Object.values(endpoints).every(urls => urls.length > 0),
        isCustomNode: source.isCustomNode ?? false,
        deployment,
        peraServices: peraServicesOfDeployment(),
        services,
    }
}

const CHAINS = Object.entries(CHAIN_CONFIG_SOURCES) as [
    ChainId,
    ChainConfigSource<ConfigFieldKey>,
][]

export const SCOPE_CONFIGS: readonly ScopeConfig[] = CHAINS.flatMap(
    ([chainId, chain]) =>
        Object.entries(chain.networks).map(([networkId, network]) =>
            toScopeConfig({ chainId, networkId }, chain, network),
        ),
)

// Plain interpolation, not toScopeKey: that validates the chain id against the
// compiled-in union and throws for a test's fixture chain.
export const lookupKeyOf = ({ chainId, networkId }: ChainScope): string =>
    `${chainId}/${networkId}`

const SCOPE_CONFIGS_BY_KEY = new Map(
    SCOPE_CONFIGS.map(row => [lookupKeyOf(row.scope), row]),
)

export const findScopeConfig = (scope: ChainScope): ScopeConfig | undefined =>
    SCOPE_CONFIGS_BY_KEY.get(lookupKeyOf(scope))
