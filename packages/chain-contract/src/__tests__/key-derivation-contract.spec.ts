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

import { keyDerivationContractTests } from './key-derivation-contract'
import { fixtureCodec, fixtureDerivation } from './fixture-chain'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

keyDerivationContractTests(() => fixtureDerivation, {
    codec: fixtureCodec,
    deriveOpts: {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'testnet',
    },
    unsupportedOpts: {
        scheme: TEST_SIGNING_SCHEMES.postQuantum,
        networkId: 'testnet',
    },
    rawKey: new Uint8Array(32).fill(7),
})
