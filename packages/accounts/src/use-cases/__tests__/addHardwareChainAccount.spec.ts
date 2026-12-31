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
    ETHEREUM,
    EVM_KEY_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { addHardwareChainAccount } from '../addHardwareChainAccount'
import { createFakeAccountDeps } from './fakeAccountDeps'

const DEVICE = {
    manufacturer: 'ledger',
    deviceId: 'device-1',
    deviceName: 'Nano X',
    transportType: 'ble',
    accountIndex: 0,
} as const

describe('addHardwareChainAccount', () => {
    beforeEach(() => {
        registerChainFamilies()
    })

    test('returns the stored account synchronously and touches no key', () => {
        const deps = createFakeAccountDeps()
        const calls = Object.keys(deps.keys).map(name =>
            vi.spyOn(deps.keys, name as keyof typeof deps.keys),
        )

        const account = addHardwareChainAccount(
            deps,
            DEVICE,
            ETHEREUM,
            EVM_KEY_ADDRESS,
        )

        expect(deps.store().accounts).toEqual([account])
        for (const call of calls) expect(call).not.toHaveBeenCalled()
    })
})
