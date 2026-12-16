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
import {
    createHash as nodeCreateHash,
    createHmac as nodeCreateHmac,
    getRandomValues as nodeGetRandomValues,
    randomBytes as nodeRandomBytes,
    webcrypto,
} from 'node:crypto'

export const subtle = webcrypto.subtle

export const randomBytes = (size: number): Buffer => nodeRandomBytes(size)

export const getRandomValues = <T extends Nullable<ArrayBufferView>>(
    array: T,
): T => nodeGetRandomValues(array as never) as T

export const createHash = nodeCreateHash

export const createHmac = nodeCreateHmac

const quickCrypto = {
    subtle,
    randomBytes,
    getRandomValues,
    createHash,
    createHmac,
}

// eslint-disable-next-line import/no-default-export -- the module the stand-in replaces has a default export
export default quickCrypto
