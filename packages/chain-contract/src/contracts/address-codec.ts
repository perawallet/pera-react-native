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

import type { DeriveOpts, PaymentUriOpts } from '../models/domain'
import type { ChainId, NetworkId } from '../models/identity'
import { createChainAdapterRegistry } from '../registry'

export type ParsedPaymentUri = PaymentUriOpts & { address: string }

/**
 * How input reads as a chain's address, valid or not. `partial` starts like
 * one, far enough in to be a deliberate attempt; `complete` is at or near full
 * length, so a paste or typo gone wrong rather than a search in progress;
 * `none` is a name or any other search term.
 */
export type AddressShape = 'none' | 'partial' | 'complete'

// Synchronous throughout: validation runs in render paths and needs no I/O.
export interface AddressCodec {
    readonly chainId: ChainId
    fromPublicKey(publicKey: Uint8Array, opts: DeriveOpts): string
    isValid(address: string, networkId?: NetworkId): boolean
    /**
     * Lets a search field call a malformed address invalid rather than a name
     * with no match. `complete` for every valid address; `none` for anything a
     * name or account search could mean.
     */
    addressShape(input: string): AddressShape
    /**
     * The one canonical spelling. Every letter case the format reads as the
     * same address gives it, which is how `addressKeyOf` tells that case is
     * noise. Never throws: input not shaped like the chain's addresses comes
     * back unchanged. The result is valid only if the input was that address.
     */
    normalize(address: string): string
    /**
     * The only valid address equality: string comparison breaks on checksum
     * case (EIP-55) and on case-insensitive encodings such as base32.
     */
    areEqual(a: string, b: string): boolean
    /** A short display form, as shown for an account with no name. */
    truncate(address: string): string
    /**
     * Two different addresses a person would take for the same one. Address
     * poisoning relies on this. Every chain follows one rule: they share every
     * character of each end their `truncate` form shows, except the innermost
     * one, since a reader compares the ends at a glance and a poisoner missing
     * one character beside the ellipsis still passes.
     * Only defined for input that passes `isValid`.
     */
    resembles(a: string, b: string): boolean
    /**
     * A payment-request link. Not for a plain receive QR: exchanges and other
     * wallets reject a URI where they expect an address.
     */
    toPaymentUri(address: string, opts?: PaymentUriOpts): string
    parsePaymentUri(uri: string): ParsedPaymentUri | undefined
}

export const addressCodecs =
    createChainAdapterRegistry<AddressCodec>('addressCodec')

/** The chain's short display form, or the address as given on a chain with no codec. */
export const truncateAddressOn = (chainId: ChainId, address: string): string =>
    addressCodecs.has(chainId)
        ? addressCodecs.get(chainId).truncate(address)
        : address

const isLetterCaseNoise = (codec: AddressCodec, address: string): boolean =>
    codec.normalize(address.toLowerCase()) ===
    codec.normalize(address.toUpperCase())

/**
 * The key for a record that names no chain, so every codec is asked in turn and
 * the first to accept the address decides. Lowercase where letter case is noise
 * (the form already on disk), else the canonical spelling. An address no codec
 * accepts is keyed as given.
 */
export const addressKeyOf = (address: string): string => {
    for (const codec of addressCodecs.list()) {
        const normalized = codec.normalize(address)
        if (!codec.isValid(normalized)) continue
        return isLetterCaseNoise(codec, normalized)
            ? normalized.toLowerCase()
            : normalized
    }
    return address
}

/**
 * Where `fragment` starts in `address` as given, or -1. A codec can't normalize
 * a part of an address, so it only decides whether case counts. It does on a
 * chain with no codec.
 */
export const addressMatchIndex = (
    chainId: ChainId,
    address: string,
    fragment: string,
): number =>
    addressCodecs.has(chainId) &&
    isLetterCaseNoise(addressCodecs.get(chainId), address)
        ? address.toLowerCase().indexOf(fragment.toLowerCase())
        : address.indexOf(fragment)
