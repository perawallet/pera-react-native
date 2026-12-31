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

import { beforeEach, describe, expect, test } from 'vitest'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    ALGORAND_ADDRESS,
    BASE,
    ETHEREUM,
    familyHdAddress,
    familyHdKeyId,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { withDefaultChains, withSelectedChains } from '../draftChains'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'
const ETHEREUM_KEY = familyHdKeyId(SEED, 'evm', 0, 0)
const ETHEREUM_ADDRESS = familyHdAddress('evm', 0, 0)

describe('draftChains', () => {
    beforeEach(() => {
        registerChainFamilies()
        getKeystoreStore().state.keys = [
            { id: SEED, type: 'seed', metadata: { scheme: 'bip39' } },
            { id: 'hd-key', type: 'ed25519', metadata: { parentKeyId: SEED } },
            {
                id: ETHEREUM_KEY,
                type: 'secp256k1',
                metadata: { parentKeyId: SEED },
            },
        ] as never
    })

    test('leaves off a default chain another account holds and removes its key', async () => {
        const deps = createFakeAccountDeps({
            accounts: [
                buildTestAccount(TEST_CUSTODY.watch, {
                    [ETHEREUM]: { address: ETHEREUM_ADDRESS },
                }),
            ],
        })
        const draft = buildTestAccount(TEST_CUSTODY.hd, {
            [ALGORAND]: { address: ALGORAND_ADDRESS, keyPairId: 'hd-key' },
        })

        const account = await withDefaultChains(deps, draft)

        expect(Object.keys(account.chains)).toEqual([ALGORAND])
        expect(deps.removedKeys).toEqual([ETHEREUM_KEY])
    })

    test("keeps a dropped entry's key while a kept chain signs with it", async () => {
        const deps = createFakeAccountDeps()
        const draft = buildTestAccount(TEST_CUSTODY.hd, {
            [ETHEREUM]: {
                address: ETHEREUM_ADDRESS,
                keyPairId: ETHEREUM_KEY,
            },
        })

        const account = await withSelectedChains(deps, draft, [BASE])

        expect(Object.keys(account.chains)).toEqual([BASE])
        expect(deps.removedKeys).toEqual([])
    })
})
