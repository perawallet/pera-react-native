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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
    toScopeKey,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import {
    ALGORAND,
    ALGORAND_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { addDelegatedWatchAccounts } from '../addDelegatedWatchAccounts'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SCOPE = { chainId: ALGORAND, networkId: 'mainnet' as NetworkId }

describe('addDelegatedWatchAccounts', () => {
    beforeEach(() => {
        registerChainFamilies()
    })

    test('records the authorities before it adds the accounts', async () => {
        const heldAtRecord: number[] = []
        const recordAuthorities = vi.fn(async () => {
            heldAtRecord.push(deps.store().accounts.length)
        })
        const deps = createFakeAccountDeps({ recordAuthorities })

        await expect(
            addDelegatedWatchAccounts(
                deps,
                'SOURCE',
                [ALGORAND_ADDRESS],
                SCOPE,
            ),
        ).resolves.toBe(1)

        expect(heldAtRecord).toEqual([0])
        expect(recordAuthorities).toHaveBeenCalledWith({
            [toScopeKey(SCOPE)]: { [ALGORAND_ADDRESS]: 'SOURCE' },
        })
        expect(deps.store().accounts).toHaveLength(1)
    })
})
