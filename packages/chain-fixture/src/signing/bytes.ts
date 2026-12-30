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

import type { Nullable } from '@perawallet/wallet-core-shared'

export const toHex = (bytes: Uint8Array): string =>
    Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

export const toBase64 = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes))

/**
 * A signed fixturehex transaction's id: the first signature, as the planner
 * derives it, or the bytes themselves when they carry none.
 */
export const transactionIdOf = (bytes: Uint8Array): string => {
    try {
        const { signatures } = JSON.parse(new TextDecoder().decode(bytes)) as {
            signatures?: Nullable<number[]>[]
        }
        const first = signatures?.[0]
        return toHex(first ? Uint8Array.from(first) : bytes)
    } catch {
        return toHex(bytes)
    }
}
