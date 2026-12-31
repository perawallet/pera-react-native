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
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { AccountNotFoundError } from '../../errors'
import { enableChain } from '../enableChain'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'

describe('enableChain', () => {
    beforeEach(() => {
        registerChainFamilies()
        getKeystoreStore().state.keys = [
            { id: SEED, type: 'seed', metadata: { scheme: 'bip39' } },
            {
                id: 'hd-key',
                type: 'secp256k1',
                metadata: { parentKeyId: SEED },
            },
        ] as never
    })

    test('removes the derived key when the account is gone by the time it derives', async () => {
        const deps = createFakeAccountDeps({
            accounts: [
                buildTestAccount(
                    TEST_CUSTODY.hd,
                    {
                        [ETHEREUM]: {
                            address: EVM_KEY_ADDRESS,
                            keyPairId: 'hd-key',
                        },
                    },
                    { id: 'hd' },
                ),
            ],
        })
        const { deriveHdKey } = deps.keys
        deps.keys.deriveHdKey = async (...args) => {
            const derived = await deriveHdKey(...args)
            deps.store().setAccounts([])
            return derived
        }

        await expect(enableChain(deps, 'hd', BASE, 'user')).rejects.toThrow(
            AccountNotFoundError,
        )

        expect(deps.removedKeys).toHaveLength(1)
        expect(deps.store().accounts).toEqual([])
    })
})
