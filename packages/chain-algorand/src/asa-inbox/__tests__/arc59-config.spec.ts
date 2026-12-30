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

import { describe, expect, test } from 'vitest'
import { getArc59Config } from '../arc59-config'
import { algorandScope } from '../../network-id'

describe('getArc59Config', () => {
    test.each([
        [
            'mainnet',
            2_449_590_623n,
            'EZRVNZFJGOUZC67FUMEC7ZMVP232TPICFTQCVZ6EQEIRRT3TIHSKZULRNI',
        ],
        [
            'testnet',
            643_020_148n,
            'YIIC6GF4DUJYZTYTZ5UEOAXONUUKZRDFOTV4EKSGD5E7BYE6EE3IVPYEDQ',
        ],
    ] as const)(
        "%s has its deployment's inbox app",
        (network, appId, appAddress) => {
            expect(getArc59Config(algorandScope(network))).toStrictEqual({
                appId,
                appAddress,
            })
        },
    )

    test.each(['betanet', 'custom'] as const)(
        '%s has no inbox app',
        network => {
            expect(getArc59Config(algorandScope(network))).toBeNull()
        },
    )

    test('another chain has no inbox app', () => {
        expect(
            getArc59Config({ chainId: 'ethereum', networkId: 'mainnet' }),
        ).toBeNull()
    })
})
