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
    ETHEREUM,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { addChainAccount } from '../addChainAccount'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'

describe('addChainAccount', () => {
    beforeEach(() => {
        registerChainFamilies()
        getKeystoreStore().state.keys = [
            { id: SEED, type: 'seed', metadata: { scheme: 'bip39' } },
            { id: 'hd-key', type: 'ed25519', metadata: { parentKeyId: SEED } },
        ] as never
    })

    test('joins an account stored at the index while its key derived', async () => {
        const holder = buildTestAccount(
            TEST_CUSTODY.hd,
            { [ALGORAND]: { address: ALGORAND_ADDRESS, keyPairId: 'hd-key' } },
            { id: 'holder' },
        )
        const deps = createFakeAccountDeps()
        const { deriveHdKey } = deps.keys
        deps.keys.deriveHdKey = async (...args) => {
            const derived = await deriveHdKey(...args)
            deps.store().addAccounts([holder])
            return derived
        }

        const account = await addChainAccount(deps, SEED, ETHEREUM, {
            account: 0,
            keyIndex: 0,
        })

        expect(account.id).toBe('holder')
        expect(deps.store().accounts).toHaveLength(1)
    })
})
