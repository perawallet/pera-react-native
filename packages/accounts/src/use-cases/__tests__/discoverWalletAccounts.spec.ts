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
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ETHEREUM,
    familyHdAddress,
    familyHdKeyId,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import type { ProbedHdIndex } from '../../hd-walk'
import { discoverWalletAccounts } from '../discoverWalletAccounts'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'

const activeOn = (account: number): ProbedHdIndex => {
    const entry = {
        address: familyHdAddress('evm', account, 0),
        keyPairId: familyHdKeyId(SEED, 'evm', account, 0),
    }
    return {
        index: { account, keyIndex: 0 },
        derived: { [ETHEREUM]: entry },
        active: { [ETHEREUM]: entry },
    }
}

describe('discoverWalletAccounts', () => {
    beforeEach(() => {
        registerChainFamilies()
    })

    test('zeroes the root key before the first add, and goes on after one fails', async () => {
        const rootKey = new Uint8Array(32).fill(9)
        const rootKeyAtAdd: Uint8Array[] = []
        const deps = createFakeAccountDeps({
            walkWallet: async () => [activeOn(0), activeOn(1)],
        })
        deps.attach({
            enableChain: () => Promise.reject(new Error('not expected')),
            addChainAccount: async (_walletId, chainId, index) => {
                rootKeyAtAdd.push(rootKey.slice())
                if (index.account === 0) throw new Error('keystore down')
                return buildTestAccount(
                    TEST_CUSTODY.hd,
                    { [chainId]: activeOn(1).active[chainId]! },
                    { id: 'second' },
                )
            },
        })

        const result = await discoverWalletAccounts(deps, SEED, { rootKey })

        expect(rootKeyAtAdd).toEqual([new Uint8Array(32), new Uint8Array(32)])
        expect(result).toMatchObject({ createdAccountIds: ['second'] })
        expect(deps.removedKeys).toContain(familyHdKeyId(SEED, 'evm', 0, 0))
    })
})
