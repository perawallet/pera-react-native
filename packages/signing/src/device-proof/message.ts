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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import {
    deviceChainAdapters,
    registrationChainOf,
} from '@perawallet/wallet-core-device'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { InvalidSignableDataError } from '../pipeline/errors'

export type ProofFields = {
    network: string
    chain: string
    deviceId: string
    secretHash: string
    nonce: string
    address: string
}

// The backend builds the same bytes: any change here breaks every released version.
const PREFIX = 'PERA-DEVICE-PROOF-V1'

const PRINTABLE_WORD = /^[\x21-\x7e]+$/
const HEX_32_BYTES = /^[0-9a-f]{64}$/

// In line order. No value may end its line, or it could add or replace one.
const FIELD_SHAPES: readonly [keyof ProofFields, RegExp][] = [
    ['network', PRINTABLE_WORD],
    ['chain', PRINTABLE_WORD],
    ['deviceId', /^\d+$/],
    ['secretHash', HEX_32_BYTES],
    ['nonce', HEX_32_BYTES],
    ['address', PRINTABLE_WORD],
]

/** @throws InvalidSignableDataError naming the field, never its value. */
export const normalProofMessage = (fields: ProofFields): Uint8Array => {
    const lines = FIELD_SHAPES.map(([name, shape]) => {
        const value = fields[name]
        if (typeof value !== 'string' || !shape.test(value)) {
            throw new InvalidSignableDataError(`device proof ${name}`)
        }
        // The backend drops an id's leading zeros before it builds the message.
        return name === 'deviceId' ? value.replace(/^0+(?=\d)/, '') : value
    })
    return new TextEncoder().encode([PREFIX, ...lines].join('\n'))
}

/** The CAIP-2 id every proof on `deployment` names, whatever chain its key is on. */
export const proofNetworkOf = (deployment: WalletMode): string => {
    const naming = deviceChainAdapters
        .list()
        .find(({ proof }) => proof?.namesDeployment)
    const network =
        naming &&
        registrationChainOf(getProvider().chains, naming.chainId, deployment)
    if (!network) {
        throw new Error(
            `No registered chain names the ${deployment} deployment`,
        )
    }
    return network
}
