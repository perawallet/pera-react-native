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

import { Decimal } from 'decimal.js'
import { addressCodecContractTests } from './address-codec-contract'
import { FIXTURE_CHAIN_ID, fixtureCodec } from './fixture-chain'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

addressCodecContractTests(() => fixtureCodec, {
    publicKey: new Uint8Array(32).fill(0xab),
    deriveOpts: {
        scheme: TEST_SIGNING_SCHEMES.ed25519,
        networkId: 'testnet',
    },
    equivalentSpellings: [`tfx${'ab'.repeat(20)}`, `TFX${'AB'.repeat(20)}`],
    lookAlikePair: [
        `tfxcdcd${'00'.repeat(16)}cdcd`,
        `tfxcdcd${'11'.repeat(16)}cdcd`,
    ],
    nearMissPair: [
        `tfxcdcd${'00'.repeat(16)}cdcd`,
        `tfxcde${'0'.repeat(33)}edcd`,
    ],
    invalid: [`fx${'ab'.repeat(19)}`, `fx${'zz'.repeat(20)}`, 'not-an-address'],
    malformed: [`fx${'ab'.repeat(19)}`, `fx${'zz'.repeat(20)}`],
    partial: ['fxabcdef12'],
    notAddressShaped: ['alice', 'alice.fx', 'not-an-address'],
    foreignUri: `otherchain:fx${'ab'.repeat(20)}`,
    paymentUriOpts: {
        amount: new Decimal('1.5'),
        assetRef: { chainId: FIXTURE_CHAIN_ID, assetId: '7' },
        label: 'rent',
        note: 'march',
    },
    networkIds: ['mainnet', 'testnet'],
})
