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
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'

/**
 * The part of a held account registration reads. Structural because the
 * accounts package depends on this one, so its account model can't be named
 * here.
 */
export type DeviceRegistrableAccount = {
    readonly chains: Readonly<
        Partial<Record<ChainId, { readonly address: string }>>
    >
}

/**
 * How the devices API turns a chain's pushes off for one device. `mutedChains`
 * lists its CAIP-2 id in `muted_chains`. `accountItems` sends every item on the
 * chain with `receive_notifications: false`, for a chain `muted_chains` refuses
 * (it 422s the whole registration).
 */
export type DeviceChainMuteChannel = 'mutedChains' | 'accountItems'

/** Structural twin of the signing package's `ProofFields`, which can't be named here. */
export type ProofFieldsLike = {
    readonly network: string
    readonly chain: string
    readonly deviceId: string
    readonly secretHash: string
    readonly nonce: string
    readonly address: string
}

/**
 * How a key of this chain proves to the devices API that this device holds it.
 * A held key's message is the same for every chain; a hardware key's is not.
 */
export interface DeviceProofAdapter {
    /** The API's `chain` value, which several chains can share. */
    readonly chain: string
    /** Set by the one chain whose network id names the deployment in every proof. */
    readonly namesDeployment?: true
    /** The address as the message and the request spell it. */
    addressOf(address: string): string
    /** What the key signs for `message`. */
    payloadOf(message: Uint8Array): Uint8Array
    /** The key store's signature as the API reads it. */
    encodeSignature(signature: Uint8Array): string
    /** Absent: a hardware key of this chain can't be proven. */
    readonly hardware?: {
        /** The encoded payload for the chain's Ledger transport. */
        payloadOf(fields: ProofFieldsLike): Uint8Array
        encodeSignature(signature: Uint8Array): string
        /** False when the bytes to sign start with "MX": the backend refuses those, so ask for a new nonce first. */
        isUsable(fields: ProofFieldsLike): boolean
    }
}

/**
 * How a chain's accounts register with the devices API. A chain registers one
 * only if the backend should hear about its accounts; membership alone decides
 * that, whatever the chain's runtime capabilities.
 *
 * The members are methods, not function properties, so a chain can type
 * `account` as its full account model: registration hands back the accounts
 * its caller passed in.
 */
export interface DeviceChainAdapter {
    readonly chainId: ChainId
    /** The devices API `account_type`; `null` for an account the chain doesn't register. */
    accountTypeOf(account: DeviceRegistrableAccount): Nullable<string>
    /** Which of two registrations of one address the backend is told about: higher wins. */
    rankOf(account: DeviceRegistrableAccount): number
    /** Whether the v3 devices API, which names no chain, takes this chain's accounts. */
    readonly isOnV3DevicesApi?: boolean
    /** How this chain's pushes are muted for one device; absent means it can't be. */
    readonly muteChannel?: DeviceChainMuteChannel
    /** Absent: this chain's keys are never proven. */
    readonly proof?: DeviceProofAdapter
}

export const deviceChainAdapters =
    createChainAdapterRegistry<DeviceChainAdapter>('device')
