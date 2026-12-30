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
import { addressCodecContractTests } from '@perawallet/wallet-core-chain-contract/testing'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { algorandDescriptor } from '../../descriptor'
import { algorandAddressCodec } from '../address-codec'
import { ALGORAND_ED25519_SCHEME } from '../../signing-schemes'

const VALID = 'EV37KES2XMAYPUQ5YT5T62RUC5LHNKERPH5QCAJFQF3735U7SE6BU5UQWM'

addressCodecContractTests(() => algorandAddressCodec, {
    publicKey: new Uint8Array(32).fill(9),
    deriveOpts: { scheme: ALGORAND_ED25519_SCHEME, networkId: 'mainnet' },
    lookAlikePair: [
        '2SSSXMFNG55PKDGKJB7MLTGIRSIYAXFCJAWSQFD6C3M7L6JLG5NJIBTGAA',
        '2SSSXMBXVWYMJ33BCFI5PED5O7LMFJZWXXSAJCU44W5M4NP4Q5YIJBTGAA',
    ],
    nearMissPair: [
        'GI4BM3CBF3YIFD5VBH6VLWNVIDEZQAN3GDFVDDF4VHZ3AL4KHGTPKGDNLE',
        'GI4BMXKT5F6XO7SVE65TIFCVWOLEGFLFD4VYNDS4MMKY2SVDEASOJ6DNLE',
    ],
    invalid: [
        VALID.toLowerCase(),
        `${VALID.slice(0, -1)}A`,
        VALID.slice(1),
        '0x52908400098527886E0F7030069857D2E4169EE7',
    ],
    malformed: [
        VALID.toLowerCase(),
        `${VALID.slice(0, -1)}A`,
        VALID.slice(1),
        `${VALID}A`,
        `${VALID.slice(0, -1)}0`,
    ],
    partial: [VALID.slice(0, 45)],
    notAddressShaped: ['alice.algo', 'My main account', 'savings', '0x1234'],
    foreignUri: `ethereum:0x52908400098527886E0F7030069857D2E4169EE7`,
    paymentUriOpts: {
        assetRef: { chainId: ALGORAND_CHAIN_ID, assetId: '31566704' },
        amount: new Decimal('1500000'),
        label: 'Coffee',
        note: 'thanks',
    },
    networkIds: algorandDescriptor.networks.map(network => network.id),
})
