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

// update-bundled-lists runs this file in Node, with nothing built and no address
// codec registered, so it imports types only and knows the formats by shape.
import type { ChainFamily } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'

type ListedAddressFormat = { shape: RegExp; isCaseSensitive: boolean }

// Only shapes some chain could sign for; anything else can never match a request.
export const LISTED_ADDRESS_FORMATS: Readonly<
    Record<ChainFamily | 'base58', ListedAddressFormat>
> = {
    algorand: { shape: /^[a-z2-7]{58}$/i, isCaseSensitive: false },
    evm: { shape: /^0x[0-9a-f]{40}$/i, isCaseSensitive: false },
    // Solana and legacy Bitcoin.
    base58: { shape: /^[1-9A-HJ-NP-Za-km-z]{26,44}$/, isCaseSensitive: true },
}

/** The key an address of a listed format is stored under, else undefined. */
export const listedAddressKeyByShape = (address: string): Optional<string> => {
    const trimmed = address.trim()
    const format = Object.values(LISTED_ADDRESS_FORMATS).find(({ shape }) =>
        shape.test(trimmed),
    )
    if (!format) return undefined
    return format.isCaseSensitive ? trimmed : trimmed.toLowerCase()
}

/** Valid, deduplicated keys; anything no chain could sign for is dropped. */
export const normalizeListedAddresses = (
    entries: readonly string[],
): string[] => [
    ...new Set(entries.flatMap(entry => listedAddressKeyByShape(entry) ?? [])),
]
