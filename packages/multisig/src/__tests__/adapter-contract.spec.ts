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
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureScope } from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureMultisigAdapter } from '@perawallet/wallet-core-chain-fixture/multisig'
import { multisigContractTests } from './adapter-contract'

const participant = (fill: number): string =>
    fixtureCodec.fromPublicKey(new Uint8Array(20).fill(fill), {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'mainnet',
    })

const parameters = {
    version: 1,
    threshold: 2,
    addresses: [participant(1), participant(2), participant(3)],
}

multisigContractTests(() => fixtureMultisigAdapter, {
    scope: fixtureScope(),
    parameters,
    rawTransactionBase64: btoa(
        JSON.stringify({
            signer: fixtureMultisigAdapter.deriveAddress(parameters),
            body: 'transfer:1',
        }),
    ),
    malformedAddress: 'not-an-address',
    participantScheme: TEST_SIGNING_SCHEMES.ed25519,
    nonParticipantScheme: TEST_SIGNING_SCHEMES.secp256k1,
})
