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
    CHAIN_IDS,
    type ChainEndpoints,
    type ChainId,
    type ChainScope,
    type NetworkId,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { UnconfiguredScopeError } from './errors'
import {
    EMPTY_PERA_SERVICES,
    peraServicesByDeployment,
    type PeraService,
    type PeraServices,
} from './pera-services'
import {
    findScopeConfig,
    lookupKeyOf,
    SCOPE_CONFIGS,
} from './scope-configs/resolve'
import { CHAIN_CONFIG_SOURCES } from './scope-configs/scope-configs.generated'
import type { ChainConfig } from './scope-configs/types'

export {
    PERA_SERVICES,
    type PeraService,
    type PeraServices,
} from './pera-services'
export type { ChainConfig } from './scope-configs/types'

/** What a saved custom node supplies; its explorer and dispenser stay empty. */
export type CustomNodeValues = Pick<ChainConfig, 'endpoints' | 'params'>

export type CustomNetworkSource = (
    scope: ChainScope,
) => CustomNodeValues | undefined

const customNodeFieldsOf = (chainId: ChainId): readonly string[] =>
    CHAIN_CONFIG_SOURCES[chainId]?.customNodeFields ?? []

/**
 * Persisted nodes are untyped; one missing a field its chain requires is not a
 * usable node. False for a chain that takes no custom node.
 */
export const isCompleteCustomNode = (
    chainId: ChainId,
    value: unknown,
): boolean => {
    const fields = customNodeFieldsOf(chainId)
    if (fields.length === 0) return false
    if (typeof value !== 'object' || value === null) return false
    const entry = value as Record<string, unknown>
    return fields.every(field => typeof entry[field] === 'string')
}

// A chain that takes a custom node is left out: it reads its node on every
// request, to pick up a saved one. A network without a URL is left out too.
const chainEndpoints = (): Record<ChainId, ChainEndpoints> => {
    const byChain = Object.fromEntries(
        CHAIN_IDS.map(chainId => [chainId, {}]),
    ) as Record<ChainId, Record<NetworkId, readonly string[]>>
    for (const { scope, chain } of SCOPE_CONFIGS) {
        if (customNodeFieldsOf(scope.chainId).length > 0) continue
        const [urls] = Object.values(chain.endpoints)
        if (urls?.length) byChain[scope.chainId][scope.networkId] = urls
    }
    return byChain
}

const CHAIN_ENDPOINTS = chainEndpoints()

/** Network id to node URLs. */
export const chainEndpointsFor = (chainId: ChainId): ChainEndpoints =>
    CHAIN_ENDPOINTS[chainId]

let customNetworkSource: CustomNetworkSource | undefined

/**
 * The saved custom node lives in a store `config` cannot import, so the
 * store's owner registers a reader here. One slot; the returned function clears
 * it only while it still holds this source, so a stale cleanup cannot drop a
 * newer registration.
 */
export const registerCustomNetworkSource = (
    source: CustomNetworkSource,
): (() => void) => {
    customNetworkSource = source
    return () => {
        if (customNetworkSource === source) {
            customNetworkSource = undefined
        }
    }
}

let peraBackendSwitch: ((chainId: ChainId) => boolean) | undefined

/**
 * The per-chain remote kill switch lives in the chain registry, which `config`
 * cannot import. It turns off only the chain's Pera services; RPC and indexer
 * paths never read it.
 */
export const setPeraBackendSwitch = (
    isSwitchedOff: (chainId: ChainId) => boolean,
): void => {
    peraBackendSwitch = isSwitchedOff
}

export const isPeraBackendSwitchedOff = (chainId: ChainId): boolean =>
    peraBackendSwitch?.(chainId) ?? false

const servedScopesByDeployment = new Map<WalletMode, ReadonlySet<string>>()
// Until relaunch: the backend switches a chain on without an app release, and
// asking again on every sync only repeats the refusal.
const refusedScopes = new Set<string>()

// Plain module state, not a store, so UI that reads isPeraScopeRefused
// re-renders through this when the answer may have changed.
let refusalsVersion = 0
const refusalListeners = new Set<() => void>()

const notifyRefusalsChanged = (): void => {
    refusalsVersion += 1
    refusalListeners.forEach(listener => listener())
}

/** Changes whenever `isPeraScopeRefused` may answer differently. */
export const getPeraScopeRefusalsVersion = (): number => refusalsVersion

/** Calls `listener` after each change; returns the unsubscribe. */
export const subscribePeraScopeRefusals = (
    listener: () => void,
): (() => void) => {
    refusalListeners.add(listener)
    return () => {
        refusalListeners.delete(listener)
    }
}

/** Records the deployment's chain list, replacing any earlier one for it. */
export const setPeraServedScopes = (
    deployment: WalletMode,
    served: readonly ChainScope[],
): void => {
    servedScopesByDeployment.set(deployment, new Set(served.map(lookupKeyOf)))
    notifyRefusalsChanged()
}

/** Records a request for the scope that the backend refused as a chain it doesn't serve. */
export const markPeraScopeRefused = (scope: ChainScope): void => {
    const key = lookupKeyOf(scope)
    // Every request for a refused scope lands here, so only a new refusal notifies.
    if (refusedScopes.has(key)) return
    refusedScopes.add(key)
    notifyRefusalsChanged()
}

/**
 * True when the scope's deployment doesn't serve its chain: a request for it
 * was refused, or the deployment's chain list left it out. A scope no
 * deployment holds (betanet, a custom node) is never refused.
 */
export const isPeraScopeRefused = (scope: ChainScope): boolean => {
    const deployment = peraDeploymentOf(scope)
    if (deployment === undefined) return false
    const key = lookupKeyOf(scope)
    if (refusedScopes.has(key)) return true
    const served = servedScopesByDeployment.get(deployment)
    return served !== undefined && !served.has(key)
}

/** Test-only: forgets every chain list and refusal. */
export const resetPeraScopeRefusals = (): void => {
    servedScopesByDeployment.clear()
    refusedScopes.clear()
    notifyRefusalsChanged()
}

export const configuredScopes = (): readonly ChainScope[] =>
    SCOPE_CONFIGS.map(row => row.scope)

const copyEndpoints = (endpoints: ChainEndpoints): ChainEndpoints =>
    Object.fromEntries(
        Object.entries(endpoints).map(([name, urls]) => [name, [...urls]]),
    )

/**
 * Throws for a scope with no endpoint URL, rather than handing back empty
 * endpoints that fail later somewhere unrelated. The custom slot resolves
 * empty until a node is saved.
 */
export const getChainConfig = (scope: ChainScope): ChainConfig => {
    const row = findScopeConfig(scope)
    if (row === undefined || !(row.isConfigured || row.isCustomNode)) {
        throw new UnconfiguredScopeError(scope)
    }
    const saved = row.isCustomNode ? customNetworkSource?.(scope) : undefined
    const { endpoints, explorerUrl, dispenserUrl, params } = row.chain
    return {
        endpoints: copyEndpoints({ ...endpoints, ...saved?.endpoints }),
        explorerUrl,
        dispenserUrl,
        params: { ...params, ...saved?.params },
    }
}

/** Resolves with no endpoint URL too, so a link outlives a missing one. */
export const getExplorerUrl = (scope: ChainScope): string | undefined =>
    findScopeConfig(scope)?.chain.explorerUrl || undefined

export const getPeraServicesConfig = (scope: ChainScope): PeraServices => ({
    ...(findScopeConfig(scope)?.peraServices ?? EMPTY_PERA_SERVICES),
})

export const getPeraDeploymentConfig = (
    deployment: WalletMode,
): PeraServices => ({ ...peraServicesByDeployment[deployment] })

/** The deployment holding the scope's chain data, or `undefined` where none does (betanet, a custom node). */
export const peraDeploymentOf = (scope: ChainScope): WalletMode | undefined =>
    findScopeConfig(scope)?.deployment

/** `peraDeploymentOf` for a scope that may be missing; `null` wherever no deployment serves it. */
export const deploymentOf = (scope: ChainScope | null): WalletMode | null =>
    scope === null ? null : (peraDeploymentOf(scope) ?? null)

const NO_PERA_SERVICES: ReadonlySet<PeraService> = new Set()

const servicesOf = (scope: ChainScope): ReadonlySet<PeraService> =>
    isPeraBackendSwitchedOff(scope.chainId) || isPeraScopeRefused(scope)
        ? NO_PERA_SERVICES
        : (findScopeConfig(scope)?.services ?? NO_PERA_SERVICES)

export const peraServicesFor = (scope: ChainScope): ReadonlySet<PeraService> =>
    new Set(servicesOf(scope))

/** True when the scope has a Pera deployment; the query client refuses Pera requests otherwise. */
export const hasPeraBackend = (scope: ChainScope): boolean =>
    servicesOf(scope).size > 0

export const hasPeraService = (
    scope: ChainScope,
    service: PeraService,
): boolean => servicesOf(scope).has(service)

const COMMERCE_HOST_PREFIX = 'commerce.'
const GIFTCARDS_HOST_PREFIX = 'giftcards.'

/**
 * Origins an iframe mounted at `url` loads from: its own, plus the `giftcards.`
 * twin a `commerce.` host 302s to (Bidali). The in-app bridge and the
 * extension's frame-src both see the post-redirect origin, so they share this.
 * Empty for a URL that doesn't parse.
 */
export const getIframeOrigins = (url: string): string[] => {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return []
    }
    const origin = parsed.origin
    if (!parsed.hostname.startsWith(COMMERCE_HOST_PREFIX)) return [origin]
    parsed.hostname =
        GIFTCARDS_HOST_PREFIX +
        parsed.hostname.slice(COMMERCE_HOST_PREFIX.length)
    return [origin, parsed.origin]
}
