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

import { describe, expect, test, vi } from 'vitest'
import * as kms from '@perawallet/wallet-core-kms'
import {
    discardLoginPassword,
    storeLoginPassword,
    withLoginPassword,
} from '../login-password'

const readStoredPassword = () =>
    withLoginPassword(password => Promise.resolve(password))

describe('login-password', () => {
    test('keeps the password in the keystore until it is discarded', async () => {
        await expect(storeLoginPassword('Correct-Horse-1234')).resolves.toBe(
            true,
        )
        expect(await readStoredPassword()).toBe('Correct-Horse-1234')

        await discardLoginPassword()

        expect(await readStoredPassword()).toBeNull()
    })

    test('runs writes in call order, so an earlier discard cannot remove a later password', async () => {
        await storeLoginPassword('old-password')

        const discarded = discardLoginPassword()
        const stored = storeLoginPassword('new-password')
        await Promise.all([discarded, stored])

        expect(await readStoredPassword()).toBe('new-password')
    })

    test('reports a keystore failure instead of throwing', async () => {
        vi.spyOn(kms, 'commitSecret').mockRejectedValueOnce(
            new Error('keystore locked'),
        )

        await expect(storeLoginPassword('Correct-Horse-1234')).resolves.toBe(
            false,
        )
        expect(await readStoredPassword()).toBeNull()
    })
})
