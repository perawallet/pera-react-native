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

import { beforeEach, describe, expect, it } from 'vitest'
import { multisigChainAdapters } from '@perawallet/wallet-core-multisig'
import { AddressMismatchError, DuplicateAccountError } from '../errors'
import { multisigParametersOf } from '../multisig'
import { addSharedAccount, sharedAccountAddress } from '../shared-account'
import { useAccountsStore } from '../store'
import { testAccount } from './accountFactory'
import { ETHEREUM, registerChainFamilies } from './chainFamilies'
import { FAKE_CHAIN_ID, registerFakeAccountsChain } from './fakeAccountsChain'

const scope = { chainId: FAKE_CHAIN_ID, networkId: 'mainnet' } as const
const parameters = { version: 1, threshold: 2, addresses: ['P1', 'P2'] }
const request = { name: 'Family', parameters, claimedAddress: 'MSIG' }
const accounts = () => useAccountsStore.getState().accounts

describe('addSharedAccount', () => {
    beforeEach(() => {
        registerFakeAccountsChain()
        multisigChainAdapters.reset()
        multisigChainAdapters.register({
            chainId: FAKE_CHAIN_ID,
            deriveAddress: () => 'MSIG',
        } as never)
        useAccountsStore.getState().resetState()
    })

    it('saves the account beside the ones already held', () => {
        const held = testAccount('watch', 'OTHER')
        useAccountsStore.getState().setAccounts([held])

        const added = addSharedAccount(scope, request)

        expect(added).toMatchObject({
            name: 'Family',
            custody: { kind: 'multisig' },
            chains: { [FAKE_CHAIN_ID]: { address: 'MSIG' } },
        })
        expect(multisigParametersOf(added, FAKE_CHAIN_ID)).toEqual(parameters)
        expect(accounts().map(({ id }) => id)).toEqual([held.id, added.id])
    })

    it('saves nothing when the participants give another address', () => {
        const claimed = { ...request, claimedAddress: 'CLAIMED' }

        expect(() => addSharedAccount(scope, claimed)).toThrow(
            AddressMismatchError,
        )
        expect(accounts()).toEqual([])
    })

    it('saves nothing when the address is held', () => {
        addSharedAccount(scope, request)

        expect(() => addSharedAccount(scope, request)).toThrow(
            DuplicateAccountError,
        )
        expect(accounts()).toHaveLength(1)
    })

    it('takes a claimed EVM address that differs from the derived one only in letter case', () => {
        const derived = `0x${'aB'.repeat(20)}`
        registerChainFamilies([ETHEREUM])
        multisigChainAdapters.register({
            chainId: ETHEREUM,
            deriveAddress: () => derived,
        } as never)
        const evmScope = { chainId: ETHEREUM, networkId: 'mainnet' } as const

        expect(
            sharedAccountAddress(evmScope, parameters, derived.toLowerCase()),
        ).toBe(derived)
        expect(() =>
            sharedAccountAddress(evmScope, parameters, `0x${'cd'.repeat(20)}`),
        ).toThrow(AddressMismatchError)
    })

    it('gives the derived address when none is claimed', () => {
        expect(sharedAccountAddress(scope, parameters, undefined)).toBe('MSIG')
    })
})
