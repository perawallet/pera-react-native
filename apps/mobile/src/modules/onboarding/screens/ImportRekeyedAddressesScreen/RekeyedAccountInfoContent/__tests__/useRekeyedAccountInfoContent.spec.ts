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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { renderHook } from '@testing-library/react'
import {
    useAccountChainStateStore,
    useHoldingsRefreshStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    registerAlgorandAccountsAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import { useRekeyedAccountInfoContent } from '../useRekeyedAccountInfoContent'

const mocks = vi.hoisted(() => ({
    useAccountBalancesQuery: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAccountBalancesQuery: mocks.useAccountBalancesQuery,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useIsNativeAssetId: () => (assetId: string) => assetId === '0',
}))

const rekeyed = (authority?: string): WalletAccount => {
    if (authority) seedAuthority('REKEYED_ADDR', authority)
    return {
        id: 'rekeyed',
        name: '',
        custody: { kind: 'watch' },
        chains: { algorand: { address: 'REKEYED_ADDR' } },
    }
}

const holding = (amount: number) => ({
    assetBalances: [{ assetId: '0', amount: new Decimal(amount) }],
    nativeValue: new Decimal(amount),
})

describe('useRekeyedAccountInfoContent', () => {
    beforeEach(() => {
        registerAlgorandAccountsAdapter()
        useAccountChainStateStore.getState().resetState()
        useHoldingsRefreshStore.getState().resetState()
        vi.clearAllMocks()
        mocks.useAccountBalancesQuery.mockReturnValue({
            accountBalances: new Map(),
            isPending: false,
        })
    })

    it('looks the auth address up as one watch account at that address', () => {
        renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
        )

        const [authAccounts, , isEnabled] =
            mocks.useAccountBalancesQuery.mock.calls[1]
        expect(authAccounts).toHaveLength(1)
        expect(authAccounts[0].chains.algorand.address).toBe('AUTH_ADDR')
        expect(authAccounts[0].custody).toEqual({ kind: 'watch' })
        expect(isEnabled).toBe(true)
    })

    it("reports the account's authority as the auth address", () => {
        const { result } = renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
        )

        expect(result.current.authAddress).toBe('AUTH_ADDR')
    })

    it('reads the rekeyed account balances at its Algorand address', () => {
        mocks.useAccountBalancesQuery.mockReturnValue({
            accountBalances: new Map([['REKEYED_ADDR', holding(5)]]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
        )

        expect(result.current.address).toBe('REKEYED_ADDR')
        expect(result.current.rekeyedAccountAlgoValue?.toString()).toBe('5')
    })

    it('looks up no auth account when the account is not rekeyed', () => {
        const { result } = renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed(undefined) }),
        )

        expect(result.current.authAddress).toBeUndefined()
        expect(mocks.useAccountBalancesQuery.mock.calls[1]).toEqual([
            [],
            expect.objectContaining({ chainId: 'algorand' }),
            false,
        ])
    })
    it('knows neither balance while they are loading', () => {
        mocks.useAccountBalancesQuery.mockReturnValue({
            accountBalances: new Map(),
            isPending: true,
        })

        const { result } = renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
        )

        expect(result.current.rekeyedAccountAlgoValue).toBeNull()
        expect(result.current.authAccountAlgoValue).toBeNull()
    })

    it('knows no balance for an account whose holdings came back empty', () => {
        const nothing = { assetBalances: [], nativeValue: new Decimal(0) }
        mocks.useAccountBalancesQuery.mockReturnValue({
            accountBalances: new Map([
                ['REKEYED_ADDR', nothing],
                ['AUTH_ADDR', nothing],
            ]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
        )

        expect(result.current.rekeyedAccountAlgoValue).toBeNull()
        expect(result.current.authAccountAlgoValue).toBeNull()
    })

    describe('when a first read failed and left a zero behind', () => {
        const failRead = (address: string) =>
            useHoldingsRefreshStore
                .getState()
                .setFirstReadFailed(
                    { chainId: 'algorand', networkId: 'mainnet' },
                    address,
                    true,
                )

        beforeEach(() => {
            mocks.useAccountBalancesQuery.mockReturnValue({
                accountBalances: new Map([
                    ['REKEYED_ADDR', holding(0)],
                    ['AUTH_ADDR', holding(0)],
                ]),
                isPending: false,
            })
        })

        it("shows the account's balance as unknown and lists no holdings", () => {
            failRead('REKEYED_ADDR')

            // Discovery records the signing address before any balance is read.
            const { result } = renderHook(() =>
                useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
            )

            expect(result.current.authAddress).toBe('AUTH_ADDR')
            expect(result.current.rekeyedAccountAlgoValue).toBeNull()
            expect(result.current.rekeyedAccountBalances).toEqual([])
        })

        it("shows the signing account's balance as unknown beside the account's own real zero", () => {
            failRead('AUTH_ADDR')

            const { result } = renderHook(() =>
                useRekeyedAccountInfoContent({ account: rekeyed('AUTH_ADDR') }),
            )

            expect(result.current.authAccountAlgoValue).toBeNull()
            expect(result.current.rekeyedAccountAlgoValue).toEqual(
                new Decimal(0),
            )
        })
    })
})
