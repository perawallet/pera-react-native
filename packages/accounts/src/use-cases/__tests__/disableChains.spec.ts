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
import { testAccount } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { LastChainRemovalError } from '../../errors'
import { disableChains } from '../disableChains'
import { createFakeAccountDeps } from './fakeAccountDeps'

describe('disableChains', () => {
    let deps: ReturnType<typeof createFakeAccountDeps>

    beforeEach(() => {
        deps = createFakeAccountDeps({
            accounts: [testAccount('local', 'ADDR', { id: 'key' })],
        })
    })

    test('writes and removes nothing when asked to drop the last chain', async () => {
        const before = deps.store().accounts

        await expect(
            disableChains(deps, 'key', [FAKE_CHAIN_ID]),
        ).rejects.toThrow(LastChainRemovalError)

        expect(deps.store().accounts).toBe(before)
        expect(deps.removedKeys).toEqual([])
    })
})
