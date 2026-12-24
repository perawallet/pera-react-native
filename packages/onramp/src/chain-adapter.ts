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
    createChainAdapterRegistry,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'

export type ConfirmReceiveContext = {
    /** The destination asset, in the chain's own asset-id encoding. */
    assetId: string
    /** True when fees and minimum balance are sponsor-covered (display the fee as 0). */
    isSponsored: boolean
}

export type EnsureCanReceiveParams = {
    address: string
    scope: ChainScope
    /** The destination asset, in the chain's own asset-id encoding. */
    assetId: string
    /**
     * Shown before anything is signed. Resolve false to cancel: `EnsureCanReceive`
     * then resolves false. A bigint returns the approved fee in native base
     * units. When omitted, the preparation proceeds unconfirmed.
     */
    confirm?: (context: ConfirmReceiveContext) => Promise<boolean | bigint>
}

/** Resolves false when the user declined, or when there is nothing to receive into. */
export type EnsureCanReceive = (
    params: EnsureCanReceiveParams,
) => Promise<boolean>

/** How the router's asset ids map onto a chain; registered by the chain package. */
export interface RampChainAdapter {
    chainId: ChainId
    /**
     * The chain's own asset id for a router asset id (CAIP-19) on `scope`'s
     * network; null for another chain's or network's id, or one it can't read.
     */
    fromRouterAssetId(
        routerAssetId: string,
        scope: ChainScope,
    ): Nullable<string>
    /**
     * Prepares an account to receive the destination asset before an order is
     * created. Throws `RampAttestationRequiredError` when a sponsored path needs
     * a device attestation, `RampSponsorUnavailableError` when the sponsor
     * refuses to pay, and `RampSharedAccountUnfundedError` when a shared account
     * can't pay for itself. Omit it on a chain that needs no preparation.
     */
    useEnsureCanReceive?: () => EnsureCanReceive
    /**
     * True when asset details offer Buy only on a token the router lists as a
     * destination. A chain that omits it offers Buy on every asset.
     */
    isBuyLimitedToDestinations?: boolean
}

export const rampChainAdapters =
    createChainAdapterRegistry<RampChainAdapter>('ramp')
