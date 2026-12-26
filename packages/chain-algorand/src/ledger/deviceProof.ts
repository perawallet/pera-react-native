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

import { sha256 } from '@noble/hashes/sha2.js'
import { Address } from 'algosdk'
import { canonify } from 'canonify'
import type { ProofFieldsLike } from '@perawallet/wallet-core-device'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'
import {
    ARC60_SCOPE_AUTH,
    buildArc60AuthSigningPayload,
} from '../signing/message/arc60'
import { encodeAlgorandLedgerMessage } from './messagePayload'

// The backend builds the same bytes: any change here breaks every released version.
const DOMAIN = 'device.perawallet.app'
const STATEMENT =
    'Lets this device show private data of this account in Pera. Approve only if you tapped Verify in Pera.'

const authenticatorData = sha256(new TextEncoder().encode(DOMAIN))

const proofJsonBytes = ({
    network,
    deviceId,
    secretHash,
    nonce,
    address,
}: ProofFieldsLike): Uint8Array =>
    new TextEncoder().encode(
        canonify({
            account_address: address,
            chain_id: '283',
            domain: DOMAIN,
            nonce,
            statement: STATEMENT,
            type: 'ed25519',
            uri: `https://${DOMAIN}/v1?network=${network}&device=${deviceId}&secret=${secretHash}`,
            version: '1',
        }),
    )

export const algorandLedgerProofPayload = (
    fields: ProofFieldsLike,
): Uint8Array =>
    encodeAlgorandLedgerMessage({
        data: encodeToBase64(proofJsonBytes(fields)),
        // The account's own key, also when it was rekeyed.
        signerPublicKey: Address.fromString(fields.address).publicKey,
        domain: DOMAIN,
        authenticatorData,
        scope: ARC60_SCOPE_AUTH,
        encoding: 'base64',
    })

export const isAlgorandLedgerProofUsable = (
    fields: ProofFieldsLike,
): boolean => {
    const [first, second] = buildArc60AuthSigningPayload(
        proofJsonBytes(fields),
        authenticatorData,
    )
    return first !== 0x4d || second !== 0x58
}
