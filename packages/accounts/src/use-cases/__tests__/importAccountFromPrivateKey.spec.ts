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
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ETHEREUM,
    EVM_KEY_ADDRESS,
    EVM_KEY_ID,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { AddressMismatchError, DuplicateAccountError } from '../../errors'
import { importAccountFromPrivateKey } from '../importAccountFromPrivateKey'
import { createFakeAccountDeps } from './fakeAccountDeps'

const privateKey = () => new Uint8Array(32).fill(7)
const zeroed = new Uint8Array(32)

const watchHolder = () =>
    buildTestAccount(TEST_CUSTODY.watch, {
        [ETHEREUM]: { address: EVM_KEY_ADDRESS },
    })

describe('importAccountFromPrivateKey', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        registerChainFamilies()
    })

    test('zeroes the private key once the account is stored', async () => {
        const key = privateKey()

        await importAccountFromPrivateKey(
            createFakeAccountDeps(),
            ETHEREUM,
            key,
        )

        expect(key).toEqual(zeroed)
    })

    test('zeroes the private key and removes the imported key on a duplicate', async () => {
        const deps = createFakeAccountDeps({ accounts: [watchHolder()] })
        const key = privateKey()

        await expect(
            importAccountFromPrivateKey(deps, ETHEREUM, key),
        ).rejects.toThrow(DuplicateAccountError)

        expect(key).toEqual(zeroed)
        expect(deps.removedKeys).toEqual([EVM_KEY_ID])
    })

    test('zeroes the private key when the import itself throws', async () => {
        const deps = createFakeAccountDeps()
        deps.keys.importRawKey = () => Promise.reject(new Error('kms down'))
        const key = privateKey()

        await expect(
            importAccountFromPrivateKey(deps, ETHEREUM, key),
        ).rejects.toThrow('kms down')

        expect(key).toEqual(zeroed)
    })

    test('throws the original error when removing the key fails too', async () => {
        const warn = vi.spyOn(logger, 'warn')
        const deps = createFakeAccountDeps()
        const error = new Error('keystore down')
        deps.keys.removeKey = () => Promise.reject(error)

        await expect(
            importAccountFromPrivateKey(
                deps,
                ETHEREUM,
                privateKey(),
                undefined,
                `0x${'ab'.repeat(20)}`,
            ),
        ).rejects.toThrow(AddressMismatchError)

        expect(warn).toHaveBeenCalledWith(
            'Could not remove an unreferenced imported key',
            { error },
        )
    })
})
