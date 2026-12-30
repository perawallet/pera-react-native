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

import { createDefaultShims } from '@algorandfoundation/keystore-core'
import type { ChainKeyStore } from '@perawallet/wallet-core-chain-contract'
import {
    createMemoryKeyStore,
    type ConformanceKeyStore,
} from '@perawallet/wallet-core-conformance-core'
import { createKmsCore } from '@perawallet/wallet-core-kms/core/createKmsCore'
import { secp256k1Shim } from '@perawallet/wallet-extension-provider/keystore/shims/secp256k1'

export type { ConformanceKeyStore }

export type EvmConformanceKeyStore = {
    keyStore: ConformanceKeyStore
    kms: ChainKeyStore
}

/**
 * The provider's keystore stack with only custody swapped: keystore-core over
 * an in-memory driver, the engine's default shims plus the
 * provider's own secp256k1 shim, and the app's kms core on top, which runs
 * the same ACL and digest checks `kmsCore` does on device.
 */
export const createEvmConformanceKeyStore =
    async (): Promise<EvmConformanceKeyStore> => {
        const keyStore = await createMemoryKeyStore(async () => [
            ...(await createDefaultShims()),
            secp256k1Shim(),
        ])
        const core = createKmsCore({
            keyStore: () => keyStore,
            keys: () => keyStore.store.state.keys,
        })
        const kms: ChainKeyStore = {
            deriveFromSeed: core.deriveFromSeed,
            importRawKey: core.importRawKey,
            sign: core.sign,
        }
        return { keyStore, kms }
    }
