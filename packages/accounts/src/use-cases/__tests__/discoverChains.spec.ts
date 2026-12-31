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
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { discoverChains } from '../discoverChains'
import { createFakeAccountDeps } from './fakeAccountDeps'

const watchAccount = (id: string, address: string) =>
    buildTestAccount(TEST_CUSTODY.watch, { [ETHEREUM]: { address } }, { id })

describe('discoverChains', () => {
    beforeEach(() => {
        registerChainFamilies()
    })

    test('keeps an account added while the probe runs', async () => {
        const added = watchAccount('added', `0x${'ab'.repeat(20)}`)
        const deps = createFakeAccountDeps({
            accounts: [watchAccount('probed', EVM_KEY_ADDRESS)],
            activityCheckOf: chainId => async addresses => {
                if (chainId !== BASE) return new Map()
                deps.store().addAccounts([added])
                return new Map(addresses.map(address => [address, true]))
            },
        })

        await expect(discoverChains(deps, 'probed')).resolves.toEqual([BASE])

        expect(deps.store().accounts.map(a => a.id)).toEqual([
            'probed',
            'added',
        ])
        expect(deps.store().accounts[0].chains[BASE]).toBeDefined()
    })
})
