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
    decodeAbiParameters,
    decodeFunctionData,
    encodeAbiParameters,
    encodeFunctionData,
    getAddress,
    size,
    slice,
    toFunctionSelector,
} from 'viem'
import type { AbiFunction, AbiParameter, Address, Hex } from 'viem'
import type { Optional } from '@perawallet/wallet-core-shared'

const SELECTOR_SIZE = 4
const WORD_DIGITS = 64
const ADDRESS_DIGITS = 40

/** The 32-byte argument word at `index`, missing bytes read as zeros as a contract that skips the length check does. */
export const argumentWordOf = (data: Hex, index: number): Hex => {
    const start = 2 + SELECTOR_SIZE * 2 + index * WORD_DIGITS
    return `0x${data.slice(start, start + WORD_DIGITS).padEnd(WORD_DIGITS, '0')}`
}

/** The address in the argument word at `index`, its upper bytes ignored as a masking contract does. */
export const addressArgumentOf = (data: Hex, index: number): Address =>
    getAddress(`0x${argumentWordOf(data, index).slice(-ADDRESS_DIGITS)}`)

// A lenient decoder would accept dirty padding or trailing bytes the contract
// might read differently, so the call must re-encode to exactly its calldata,
// plus at most `maxTrailingBytes` the caller knows the contract never reads.
export const readFunction = (
    functions: readonly AbiFunction[],
    data: Hex,
    maxTrailingBytes = 0,
): Optional<{ name: string; args: readonly unknown[] }> => {
    if (size(data) < SELECTOR_SIZE) return undefined
    const selector = slice(data, 0, SELECTOR_SIZE).toLowerCase()
    const item = functions.find(
        candidate => toFunctionSelector(candidate) === selector,
    )
    if (!item) return undefined
    const { args = [] } = decodeFunctionData({ abi: [item], data })
    const encoded = encodeFunctionData({ abi: [item], args })
    const isEncodedPrefix = data.toLowerCase().startsWith(encoded.toLowerCase())
    const trailingBytes = size(data) - size(encoded)
    return isEncodedPrefix && trailingBytes <= maxTrailingBytes
        ? { name: item.name, args }
        : undefined
}

/** ABI parameters that re-encode to exactly `input`, or undefined; never throws. */
export const decodeParametersExactly = (
    parameters: readonly AbiParameter[],
    input: Hex,
): Optional<readonly unknown[]> => {
    try {
        const values = decodeAbiParameters(parameters, input)
        const encoded = encodeAbiParameters(parameters, values)
        return encoded.toLowerCase() === input.toLowerCase()
            ? values
            : undefined
    } catch {
        return undefined
    }
}
