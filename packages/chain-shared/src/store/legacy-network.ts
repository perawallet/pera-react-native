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

// Everything here serves the pre-mode single-network formats: the v1 and v2
// blobs, `config.defaultNetwork` and the hydrate-time check of the Algorand
// override. Nothing else in the store depends on a chain.

import {
    CUSTOM_NETWORK_ID,
    isLegacyNetwork,
    type ChainId,
    type NetworkId,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { isCompleteCustomNode } from '@perawallet/wallet-core-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'

// chain-shared can't import a chain package. The pre-mode blobs held a single
// network, Algorand's, and Algorand's override is the one hydrate checks.
// lanekeep-ignore-next-line pera/no-algorand-terms-in-chain-neutral-packages reason: the pre-mode blobs persisted this chain's selection under this value
export const PRE_MODE_CHAIN_ID = 'algorand' satisfies ChainId

// Folded in on hydrate, never written. Kept on disk so a crash mid-migration
// or a downgraded build still finds the config.
export const LEGACY_CUSTOM_NETWORK_KEY = 'custom-network-store'

type Overrides = Partial<Record<ChainId, NetworkId>>

export const selectionForLegacyNetwork = (
    network: string,
): { mode: WalletMode; legacyOverride: Optional<NetworkId> } => {
    if (network === 'mainnet') {
        return { mode: 'live', legacyOverride: undefined }
    }
    return {
        mode: 'developer',
        legacyOverride: network === 'testnet' ? undefined : network,
    }
}

export const withLegacyOverride = (
    overrides: Overrides,
    legacyOverride: Optional<NetworkId>,
): Overrides => {
    const { [PRE_MODE_CHAIN_ID]: _dropped, ...rest } = overrides
    return legacyOverride === undefined
        ? rest
        : { ...rest, [PRE_MODE_CHAIN_ID]: legacyOverride }
}

/**
 * Checked on hydrate, before any chain registers. An unknown override (a
 * device that picked 'fnet' before the custom slot replaced it) reaches
 * `getAlgorandChainConfig`, which throws `UnconfiguredScopeError` in every
 * render that reads it. A `'custom'` override without a complete saved node
 * resolves every endpoint to `''`, and `useAlgorandClient` throws during render.
 */
export const isLegacyOverrideUsable = (
    override: unknown,
    customNetworks: readonly { id: NetworkId }[],
): override is NetworkId =>
    isLegacyNetwork(override) &&
    override !== 'mainnet' &&
    (override !== CUSTOM_NETWORK_ID ||
        customNetworks.some(
            entry =>
                entry.id === CUSTOM_NETWORK_ID &&
                isCompleteCustomNode(PRE_MODE_CHAIN_ID, entry),
        ))

export const readLegacyCustomNetworks = (): unknown[] => {
    const raw = getProvider().keyValueStorage.getItem(LEGACY_CUSTOM_NETWORK_KEY)
    if (raw === null) return []
    try {
        const legacy = (
            JSON.parse(raw) as Nullable<{ state?: { customNetwork?: unknown } }>
        )?.state?.customNetwork
        return typeof legacy === 'object' && legacy !== null
            ? [{ ...legacy, id: CUSTOM_NETWORK_ID }]
            : []
    } catch {
        return []
    }
}

const migrateV1 = (persisted: unknown): unknown => ({
    selectedNetworkByChain: {
        [PRE_MODE_CHAIN_ID]: (persisted as Nullable<{ network?: unknown }>)
            ?.network,
    },
    customNetworksByChain: { [PRE_MODE_CHAIN_ID]: readLegacyCustomNetworks() },
})

/**
 * Keyed on v2's legacy-chain entry, not `globalNetwork`: every v2 writer kept
 * the two in step.
 */
const migrateV2 = (persisted: unknown): unknown => {
    const state = (persisted ?? {}) as {
        selectedNetworkByChain?: Record<string, unknown>
        customNetworksByChain?: unknown
    }
    const entry = state.selectedNetworkByChain?.[PRE_MODE_CHAIN_ID]
    if (typeof entry !== 'string') {
        return {
            selectedNetworkByChain: state.selectedNetworkByChain,
            customNetworksByChain: state.customNetworksByChain,
        }
    }
    const { mode, legacyOverride } = selectionForLegacyNetwork(entry)
    return {
        mode,
        selectedNetworkByChain: withLegacyOverride(
            state.selectedNetworkByChain as Overrides,
            legacyOverride,
        ),
        customNetworksByChain: state.customNetworksByChain,
    }
}

/**
 * v1 kept one `network` for the whole wallet and the custom config in its own
 * store; v2 a global selection plus per-chain entries. The output is left
 * raw; `mergePersistedNetwork` validates it next.
 */
export const migrateLegacyNetworkState = (
    persisted: unknown,
    version: number,
): unknown => migrateV2(version < 2 ? migrateV1(persisted) : persisted)
