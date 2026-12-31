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
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    familyHdKeyId,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { probeChainEntries } from '../probeChainEntries'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'

const hdAccount = () =>
    buildTestAccount(TEST_CUSTODY.hd, {
        [ETHEREUM]: { address: EVM_KEY_ADDRESS, keyPairId: 'hd-key' },
    })

describe('probeChainEntries', () => {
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

    test('derives nothing for a chain with no activity check', async () => {
        const deps = createFakeAccountDeps({
            activityCheckOf: () => undefined,
        })
        const deriveHdKey = vi.spyOn(deps.keys, 'deriveHdKey')

        await expect(
            probeChainEntries(deps, hdAccount(), [BASE]),
        ).resolves.toEqual({ active: new Map(), unusedKeys: [] })
        expect(deriveHdKey).not.toHaveBeenCalled()
    })

    test('reads a rejected check as inactive and lists its key as unused', async () => {
        const deps = createFakeAccountDeps({
            activityCheckOf: () => () => Promise.reject(new Error('offline')),
        })

        await expect(
            probeChainEntries(deps, hdAccount(), [BASE]),
        ).resolves.toEqual({
            active: new Map(),
            unusedKeys: [familyHdKeyId(SEED, 'evm', 0, 0)],
        })
    })
})
