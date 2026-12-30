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
import { config } from './main'
import {
    EMPTY_PERA_SERVICES,
    peraServicesByDeployment,
    type PeraService,
    type PeraServices,
} from './pera-services'
import {
    ALGORAND_SCOPE_CONFIGS,
    type AlgorandChainConfig,
} from './scope-configs/algorand'
import {
    SCOPE_CONFIGS,
    type ChainConfigByChain,
    type ScopeConfig,
} from './scope-configs/scope-configs.generated'

export {
    PERA_SERVICES,
    type PeraService,
    type PeraServices,
} from './pera-services'
export type { AlgorandChainConfig } from './scope-configs/algorand'
export type { EvmChainConfig } from './scope-configs/evm'

export type ChainConfig = ChainConfigByChain[ChainId]

/** What a saved custom node supplies; its explorer and dispenser stay empty. */
export type CustomNetworkEndpoints = Pick<
    AlgorandChainConfig,
    | 'algodUrl'
    | 'indexerUrl'
    | 'algodToken'
    | 'indexerToken'
    | 'genesisHash'
    | 'genesisId'
>

/**
 * The node as the user saved it; the tokens are optional there. Saved as a
 * single unit, never merged: a half-updated config (new host, stale genesis
 * hash) would fail every signing attempt with a confusing cross-network
 * mismatch rather than anything pointing at the real cause.
 */
export type CustomNetworkConfig = Omit<
    CustomNetworkEndpoints,
    'algodToken' | 'indexerToken'
> & {
    algodToken?: string
    indexerToken?: string
}

/** Persisted configs are untyped; one missing a required field is not a usable node. */
export const isCustomNetworkConfig = (
    value: unknown,
): value is CustomNetworkConfig => {
    if (typeof value !== 'object' || value === null) return false
    const entry = value as Record<string, unknown>
    return (
        typeof entry.algodUrl === 'string' &&
        typeof entry.indexerUrl === 'string' &&
        typeof entry.genesisHash === 'string' &&
        typeof entry.genesisId === 'string'
    )
}

export type CustomNetworkSource = (
    scope: ChainScope,
) => CustomNetworkEndpoints | undefined

// Algorand's rows carry no endpoints: its node URLs come from
// getAlgorandChainConfig, which overlays a saved custom node per request. An
// EVM network without an RPC URL is left out.
const chainEndpoints = (): Record<ChainId, ChainEndpoints> => {
    const byChain = Object.fromEntries(
        CHAIN_IDS.map(chainId => [chainId, {}]),
    ) as Record<ChainId, Record<NetworkId, readonly string[]>>
    for (const { scope, endpoints } of SCOPE_CONFIGS) {
        if (endpoints) byChain[scope.chainId][scope.networkId] = endpoints
    }
    return byChain
}

const CHAIN_ENDPOINTS = chainEndpoints()

export const chainEndpointsFor = (chainId: ChainId): ChainEndpoints =>
    CHAIN_ENDPOINTS[chainId]

// Compared field by field, not through toScopeKey: that validates the chain id
// against the compiled-in union and throws for a test's fixture chain, and
// nothing here is persisted.
const findRow = <R extends { scope: ChainScope }>(
    rows: readonly R[],
    scope: ChainScope,
): R | undefined =>
    rows.find(
        row =>
            row.scope.chainId === scope.chainId &&
            row.scope.networkId === scope.networkId,
    )

const findScopeConfig = (scope: ChainScope): ScopeConfig | undefined =>
    findRow(SCOPE_CONFIGS, scope)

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

// Plain interpolation, not toScopeKey: that validates the chain id, and a
// request path must not throw on one.
const refusalKeyOf = ({ chainId, networkId }: ChainScope): string =>
    `${chainId}/${networkId}`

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
    servedScopesByDeployment.set(deployment, new Set(served.map(refusalKeyOf)))
    notifyRefusalsChanged()
}

/** Records a request for the scope that the backend refused as a chain it doesn't serve. */
export const markPeraScopeRefused = (scope: ChainScope): void => {
    const key = refusalKeyOf(scope)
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
    const key = refusalKeyOf(scope)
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

/**
 * Throws for a scope no row configures, rather than handing back empty
 * endpoints that fail later somewhere unrelated.
 */
export const getChainConfig = <C extends ChainId>(
    scope: ChainScope & { chainId: C },
): ChainConfigByChain[C] => {
    const row = findScopeConfig(scope)
    if (row?.chain === undefined) {
        throw new UnconfiguredScopeError(scope)
    }
    const chain = row.acceptsCustomNode
        ? { ...row.chain, ...customNetworkSource?.(scope) }
        : { ...row.chain }
    // The row matched scope.chainId, so its config is C's.
    return chain as ChainConfigByChain[C]
}

/** For Algorand-only code holding an arbitrary scope; any other chain throws. */
export const getAlgorandChainConfig = (
    scope: ChainScope,
): AlgorandChainConfig => {
    const row = findRow(ALGORAND_SCOPE_CONFIGS, scope)
    if (row === undefined) {
        throw new UnconfiguredScopeError(scope)
    }
    return getChainConfig(row.scope)
}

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

/**
 * ARC-59 inbox app id/address for `scope`, or `null` where the inbox app is
 * not deployed.
 *
 * Returned `null` rather than TestNet's ids: those ids do not exist on another
 * chain, so building against them aims a wrong app id at the real chain's
 * algod. Group atomicity meant no funds moved, but it failed opaquely — the
 * caller now fails with a typed error instead.
 */
export const getArc59Config = (
    scope: ChainScope,
): { appId: bigint; appAddress: string } | null => {
    const networkId = findRow(ALGORAND_SCOPE_CONFIGS, scope)?.scope.networkId
    if (networkId === 'mainnet') return config.arc59.mainnet
    if (networkId === 'testnet') return config.arc59.testnet
    return null
}
