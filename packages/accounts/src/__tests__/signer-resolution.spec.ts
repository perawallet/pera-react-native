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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    ChainAdapterNotRegisteredError,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { accountsChainAdapters } from '../chain-adapter'
import {
    canMoveAuthorityTo,
    canSignWith,
    getAuthAccount,
    getDelegatedAccount,
    resolveAuthAccount,
    resolveSignerForAccount,
    signingAddressesOn,
} from '../signer-resolution'
import { DelegationTargetNotFoundError } from '../errors'
import type { WalletAccount } from '../models'
import { useAccountChainStateStore } from '../store'
import { testAccount } from './accountFactory'
import {
    FAKE_CHAIN_ID,
    MAINNET_SCOPE,
    TESTNET_SCOPE,
    fakeAccountsChain,
    registerFakeAccountsChain,
    seedAuthority,
} from './fakeAccountsChain'

const account = (
    address: string,
    extra: Partial<WalletAccount> = {},
): WalletAccount => testAccount('local', address, { id: address, ...extra })

beforeEach(() => {
    registerFakeAccountsChain()
    useAccountChainStateStore.getState().resetState()
    useNetworkStore.getState().setMode('live')
})

describe('signer resolution', () => {
    it('routes to the adapter registered for the chain asked about', () => {
        const a = account('A')
        const accounts = [a]
        const { adapter } = fakeAccountsChain()
        vi.mocked(adapter.resolveSigner).mockReturnValue({
            kind: 'watch',
            account: a,
        })

        expect(resolveSignerForAccount(a, accounts, FAKE_CHAIN_ID)).toEqual({
            kind: 'watch',
            account: a,
        })
        expect(adapter.resolveSigner).toHaveBeenCalledWith(
            a,
            accounts,
            MAINNET_SCOPE,
        )
    })

    it('asks the adapter on the selected network', () => {
        const a = account('A')
        const { adapter } = fakeAccountsChain()
        useNetworkStore.getState().setMode('developer')

        getAuthAccount(a, [a], FAKE_CHAIN_ID)
        resolveSignerForAccount(a, [a], FAKE_CHAIN_ID)

        expect(adapter.getAuthAccount).toHaveBeenCalledWith(
            a,
            [a],
            TESTNET_SCOPE,
        )
        expect(adapter.resolveSigner).toHaveBeenCalledWith(
            a,
            [a],
            TESTNET_SCOPE,
        )
    })

    it("returns the chain's auth account, and derives the rest from it", () => {
        const auth = account('S')
        const a = account('A')
        seedAuthority('A', 'S')
        const { adapter } = fakeAccountsChain()
        vi.mocked(adapter.getAuthAccount).mockReturnValue(auth)

        expect(getAuthAccount(a, [a, auth], FAKE_CHAIN_ID)).toBe(auth)
        expect(resolveAuthAccount(a, [a, auth], FAKE_CHAIN_ID)).toBe(auth)
        expect(getDelegatedAccount('A', [a, auth], FAKE_CHAIN_ID)).toBe(auth)
    })

    it('throws DelegationTargetNotFoundError when the chain finds no auth account', () => {
        const a = account('A')
        seedAuthority('A', 'GONE')
        vi.mocked(fakeAccountsChain().adapter.getAuthAccount).mockReturnValue(
            null,
        )

        expect(() => resolveAuthAccount(a, [a], FAKE_CHAIN_ID)).toThrow(
            expect.objectContaining({
                metadata: expect.objectContaining({
                    params: { authorityAddress: 'GONE' },
                }),
            }),
        )
        expect(() => resolveAuthAccount(a, [a], FAKE_CHAIN_ID)).toThrow(
            DelegationTargetNotFoundError,
        )
    })

    it('throws for a chain with no registered adapter', () => {
        const a = account('A')

        expect(() =>
            resolveSignerForAccount(a, [a], 'nowhere' as typeof FAKE_CHAIN_ID),
        ).toThrow(ChainAdapterNotRegisteredError)
    })

    it('cannot sign, rather than throwing, on a chain with no registered adapter', () => {
        const a = account('A')

        expect(canSignWith(a, [a], 'nowhere' as typeof FAKE_CHAIN_ID)).toBe(
            false,
        )
    })
})

describe('signingAddressesOn', () => {
    const OTHER_CHAIN = 'other' as ChainId

    const spanning = (): WalletAccount =>
        account('A', {
            chains: {
                [FAKE_CHAIN_ID]: { address: 'A', keyPairId: 'a-key' },
                [OTHER_CHAIN]: { address: '0xA', keyPairId: 'other-key' },
            },
        })

    const registerOtherChain = (canSign: boolean): void => {
        accountsChainAdapters.register({
            ...fakeAccountsChain().adapter,
            chainId: OTHER_CHAIN,
            resolveSigner: vi.fn((held: WalletAccount) =>
                canSign
                    ? { kind: 'ok' as const, signer: held }
                    : { kind: 'watch' as const, account: held },
            ),
        })
    }

    it('lists the address on each chain it can sign on, in the order asked', () => {
        const a = spanning()
        registerOtherChain(true)

        expect(
            signingAddressesOn(a, [a], [OTHER_CHAIN, FAKE_CHAIN_ID]),
        ).toEqual(['0xA', 'A'])
    })

    it('skips a chain the account has no entry on', () => {
        const a = account('A')
        registerOtherChain(true)

        expect(
            signingAddressesOn(a, [a], [OTHER_CHAIN, FAKE_CHAIN_ID]),
        ).toEqual(['A'])
    })

    it('skips a chain nothing held can sign on', () => {
        const a = spanning()
        registerOtherChain(false)

        expect(
            signingAddressesOn(a, [a], [FAKE_CHAIN_ID, OTHER_CHAIN]),
        ).toEqual(['A'])
    })
})

describe('canMoveAuthorityTo', () => {
    it('asks the chain about the held accounts, and refuses one not held', () => {
        const accounts = [account('SRC'), account('TGT')]
        const { authority } = fakeAccountsChain().adapter
        vi.mocked(authority!.isEligibleTarget).mockImplementation(
            (_kindId, target) => target.id === 'TGT',
        )

        expect(canMoveAuthorityTo('TGT', 'SRC', accounts, TESTNET_SCOPE)).toBe(
            true,
        )
        expect(authority!.isEligibleTarget).toHaveBeenCalledWith(
            expect.any(String),
            accounts[1],
            accounts[0],
            accounts,
            TESTNET_SCOPE,
        )
        expect(canMoveAuthorityTo('SRC', 'TGT', accounts, TESTNET_SCOPE)).toBe(
            false,
        )
        expect(canMoveAuthorityTo('GONE', 'SRC', accounts, TESTNET_SCOPE)).toBe(
            false,
        )
    })
})
