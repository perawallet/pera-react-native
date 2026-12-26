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

// For suites outside this package that sign with Algorand keys; aliased as
// `@perawallet/wallet-core-chain-algorand/testing` by consumers, never built.
import nacl from 'tweetnacl'
import {
    fromSeed,
    KeyContext,
    XHDWalletAPI,
} from '@algorandfoundation/xhd-wallet-api'

export { algorandAccountsAdapter } from '../accounts/adapter'
export { algorandDescriptor } from '../descriptor'
export { algorandDeviceAdapter } from '../device/adapter'

export const ed25519FromSeed = (seed: Uint8Array) => {
    const { publicKey, secretKey } = nacl.sign.keyPair.fromSeed(seed)
    return {
        publicKey,
        sign: async (data: Uint8Array) => nacl.sign.detached(data, secretKey),
    }
}

/** The first address key of an HD wallet, signing raw bytes as the key store does. */
export const hdKeyFromSeed = async (seed: Uint8Array) => {
    const rootKey = fromSeed(Buffer.from(seed))
    const xhd = new XHDWalletAPI()
    return {
        publicKey: await xhd.keyGen(rootKey, KeyContext.Address, 0, 0),
        sign: (data: Uint8Array) =>
            xhd.signAlgoTransaction(rootKey, KeyContext.Address, 0, 0, data),
    }
}

export const verifyEd25519 = nacl.sign.detached.verify
