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
import { logger } from '@perawallet/wallet-core-shared'
import { testAccount } from '../../__tests__/accountFactory'
import { deriveClaimedKey } from '../../key-claims'
import {
    removeUnclaimedKeys,
    removeUnreferencedKey,
    removeUnreferencedKeys,
} from '../keyCleanup'
import { createFakeAccountDeps } from './fakeAccountDeps'

describe('keyCleanup', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
    })

    test('keeps a key an account references', async () => {
        const deps = createFakeAccountDeps()

        await removeUnreferencedKeys(
            deps,
            [testAccount('local')],
            ['local-key', 'orphan'],
        )

        expect(deps.removedKeys).toEqual(['orphan'])
    })

    test('keeps a key a flow is still deriving', async () => {
        const deps = createFakeAccountDeps()
        let finish: () => void = () => {}
        const derivation = deriveClaimedKey('claimed', async () => {
            await new Promise<void>(resolve => {
                finish = resolve
            })
            return { keyPairId: 'claimed' }
        })

        await removeUnclaimedKeys(deps, ['claimed', 'orphan'])
        finish()
        await derivation

        expect(deps.removedKeys).toEqual(['orphan'])
    })

    test('removes a repeated id once', async () => {
        const deps = createFakeAccountDeps()

        await removeUnreferencedKeys(deps, [], ['orphan', 'orphan'])

        expect(deps.removedKeys).toEqual(['orphan'])
    })

    test('logs a failed removal instead of throwing', async () => {
        const warn = vi.spyOn(logger, 'warn')
        const deps = createFakeAccountDeps()
        const error = new Error('keystore down')
        deps.keys.removeKey = () => Promise.reject(error)

        await expect(
            removeUnreferencedKey(deps, [], 'orphan'),
        ).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalledWith(
            'Could not remove an unreferenced imported key',
            { error },
        )
    })
})
