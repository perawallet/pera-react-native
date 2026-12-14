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
    createHash as nodeCreateHash,
    createHmac as nodeCreateHmac,
    getRandomValues as nodeGetRandomValues,
    randomBytes as nodeRandomBytes,
    webcrypto,
} from 'node:crypto'

// `node:crypto`'s random functions are replaced by the seeded generator in
// `determinism.setup.ts`, so everything drawn through this module is repeatable.
export const subtle = webcrypto.subtle

export const randomBytes = (size: number): Buffer => nodeRandomBytes(size)

export const getRandomValues = <T extends ArrayBufferView | null>(
    array: T,
): T => nodeGetRandomValues(array as never) as T

export const createHash = nodeCreateHash

export const createHmac = nodeCreateHmac

export default {
    subtle,
    randomBytes,
    getRandomValues,
    createHash,
    createHmac,
}
