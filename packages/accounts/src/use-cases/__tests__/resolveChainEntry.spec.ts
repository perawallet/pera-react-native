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
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    EVM_KEY_ID,
    EVM_KEY_PUBLIC,
    familyHdAddress,
    familyHdKeyId,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import {
    ChainNotEligibleError,
    DeviceAddressRequiredError,
    WalletCannotDeriveError,
} from '../../errors'
import { resolveChainEntry } from '../resolveChainEntry'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'
const entry = { address: EVM_KEY_ADDRESS }
const signing = { ...entry, keyPairId: EVM_KEY_ID }

const hdAccount = () =>
    buildTestAccount(TEST_CUSTODY.hd, {
        [ETHEREUM]: { ...entry, keyPairId: 'hd-key' },
    })
const keyAccount = () =>
    buildTestAccount(TEST_CUSTODY.local, { [ETHEREUM]: signing })
const hardwareAccount = () =>
    buildTestAccount(TEST_CUSTODY.hardware, { [ETHEREUM]: entry })
const watchAccount = () =>
    buildTestAccount(TEST_CUSTODY.watch, { [ETHEREUM]: entry })
const multisigAccount = () =>
    buildTestAccount(TEST_CUSTODY.multisig, { [ETHEREUM]: entry })

const deps = () => {
    const fake = createFakeAccountDeps()
    fake.keys.publicKeyOf = id =>
        id === EVM_KEY_ID ? EVM_KEY_PUBLIC : undefined
    return fake
}

describe('resolveChainEntry', () => {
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

    test('derives an HD account its own index on the chain', async () => {
        await expect(
            resolveChainEntry(deps(), hdAccount(), BASE),
        ).resolves.toEqual({
            address: familyHdAddress('evm', 0, 0),
            keyPairId: familyHdKeyId(SEED, 'evm', 0, 0),
        })
    })

    test("addresses a standalone account's own key on the chain", async () => {
        await expect(
            resolveChainEntry(deps(), keyAccount(), BASE),
        ).resolves.toEqual(signing)
    })

    test('takes a hardware account the address read from its device', async () => {
        await expect(
            resolveChainEntry(deps(), hardwareAccount(), BASE, {
                deviceAddress: EVM_KEY_ADDRESS,
            }),
        ).resolves.toEqual(entry)
    })

    test('takes a watch account the address it already watches', async () => {
        await expect(
            resolveChainEntry(deps(), watchAccount(), BASE),
        ).resolves.toEqual(entry)
    })

    test.each([
        [
            'an HD account whose seed is gone',
            () =>
                buildTestAccount(TEST_CUSTODY.hd, {
                    [ETHEREUM]: { ...entry, keyPairId: 'gone' },
                }),
            BASE,
            WalletCannotDeriveError,
        ],
        [
            'a standalone key from another family',
            keyAccount,
            ALGORAND,
            ChainNotEligibleError,
        ],
        [
            'a hardware account with no device address',
            hardwareAccount,
            BASE,
            DeviceAddressRequiredError,
        ],
        [
            'a watched address the chain cannot read',
            watchAccount,
            ALGORAND,
            ChainNotEligibleError,
        ],
        ['a multisig account', multisigAccount, BASE, ChainNotEligibleError],
    ])('rejects %s', async (_name, account, chainId, error) => {
        await expect(
            resolveChainEntry(deps(), account(), chainId),
        ).rejects.toThrow(error)
    })
})
