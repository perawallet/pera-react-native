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
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { importWatchAccount } from '../importWatchAccount'
import { createFakeAccountDeps } from './fakeAccountDeps'

describe('importWatchAccount', () => {
    beforeEach(() => {
        registerChainFamilies()
    })

    test('never touches a key, probing included', async () => {
        const deps = createFakeAccountDeps({
            activityCheckOf: () => async addresses =>
                new Map(addresses.map(address => [address, true])),
        })
        const calls = Object.keys(deps.keys).map(name =>
            vi.spyOn(deps.keys, name as keyof typeof deps.keys),
        )

        const account = await importWatchAccount(
            deps,
            ETHEREUM,
            EVM_KEY_ADDRESS,
        )

        expect(account.chains[BASE]).toMatchObject({ enabledBy: 'discovery' })
        for (const call of calls) expect(call).not.toHaveBeenCalled()
    })
})
