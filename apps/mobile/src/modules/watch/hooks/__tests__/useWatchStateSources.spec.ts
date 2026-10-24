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
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useWatchStateSources } from '../useWatchStateSources'

type TestAccount = { id: string; addresses: Record<string, string> }

const REQUEST = vi.hoisted(() => ({ id: 'dapp:r-1', title: 'dApp request' }))

const state = vi.hoisted(() => ({
    accountsByChain: {} as Record<string, unknown[]>,
    deployment: 'live',
    privacyMode: false,
    rate: 2 as number | null,
    portfolio: vi.fn(),
    favorites: vi.fn(),
    nfts: vi.fn(),
    requests: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSigningAccounts: (chainId: string) =>
        state.accountsByChain[chainId] ?? [],
    addressOn: (account: TestAccount, scope: { chainId: string }) =>
        account.addresses[scope.chainId],
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'testnet' }),
    useWalletDeployment: () => state.deployment,
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({
        preferredCurrency: 'EUR',
        usdToPreferred: (usd: Decimal) =>
            state.rate === null ? null : usd.mul(state.rate),
    }),
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettings: () => ({ privacyMode: state.privacyMode }),
}))

vi.mock('@hooks/useCapableChainIds', () => ({
    useCapableChainId: (capability: string) => `chain-of-${capability}`,
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: (key: string) => key, currentLanguage: 'pt-BR' }),
}))

vi.mock('@hooks/useNetworkLabel', () => ({
    useNetworkLabel: () => (network: string) => `label:${network}`,
}))

vi.mock('@modules/widgets', () => ({
    useWidgetReceiveTargets: () => [
        {
            address: 'ADDR1',
            name: 'Main',
            paymentUri: 'algorand://ADDR1',
            chain: null,
        },
    ],
}))

vi.mock('../useWatchPortfolio', () => ({
    useWatchPortfolio: (...args: unknown[]) => {
        state.portfolio(...args)
        return { total: null, totalAlgo: null, change: null, accounts: [] }
    },
}))

vi.mock('../useWatchFavoritesQuery', () => ({
    useWatchFavoritesQuery: (...args: unknown[]) => {
        state.favorites(...args)
        return { favorites: [] }
    },
}))

vi.mock('../useWatchNftsQuery', () => ({
    useWatchNftsQuery: (...args: unknown[]) => {
        state.nfts(...args)
        return { nfts: [] }
    },
}))

vi.mock('../useWatchRequestsQuery', () => ({
    useWatchRequestsQuery: (...args: unknown[]) => {
        state.requests(...args)
        return { requests: [REQUEST] }
    },
}))

const account = (id: string, addresses: Record<string, string>) =>
    ({ id, addresses }) as TestAccount

describe('useWatchStateSources', () => {
    beforeEach(() => {
        state.accountsByChain = {
            'chain-of-balanceHistory': [
                account('a', { 'chain-of-balanceHistory': 'PORT1' }),
                account('b', { 'chain-of-balanceHistory': 'PORT2' }),
            ],
            'chain-of-assetFavorites': [
                account('a', { 'chain-of-assetFavorites': 'FAV1' }),
                // No address on this chain: skipped rather than sent as undefined.
                account('b', {}),
            ],
            'chain-of-nft': [account('a', { 'chain-of-nft': 'NFT1' })],
        }
        state.deployment = 'live'
        state.privacyMode = false
        state.rate = 2
        state.portfolio.mockClear()
        state.favorites.mockClear()
        state.nfts.mockClear()
        state.requests.mockClear()
    })

    it('takes the requests from the requests query, in privacy mode too', () => {
        const { result, rerender } = renderHook(() => useWatchStateSources())
        expect(state.requests).toHaveBeenLastCalledWith(false)
        expect(result.current.requests).toEqual([REQUEST])

        state.privacyMode = true
        rerender()

        expect(state.requests).toHaveBeenLastCalledWith(true)
        expect(result.current.requests).toEqual([REQUEST])
    })

    it('reads each section from the chain that offers its capability', () => {
        renderHook(() => useWatchStateSources())

        expect(state.portfolio).toHaveBeenCalledWith(
            state.accountsByChain['chain-of-balanceHistory'],
            { chainId: 'chain-of-balanceHistory', networkId: 'testnet' },
            true,
        )
        expect(state.favorites).toHaveBeenCalledWith(
            ['FAV1'],
            { chainId: 'chain-of-assetFavorites', networkId: 'testnet' },
            true,
        )
        expect(state.nfts).toHaveBeenCalledWith(
            ['NFT1'],
            { chainId: 'chain-of-nft', networkId: 'testnet' },
            true,
        )
    })

    it('turns the holdings queries off in privacy mode', () => {
        state.privacyMode = true

        const { result } = renderHook(() => useWatchStateSources())

        expect(state.portfolio.mock.calls[0]![2]).toBe(false)
        expect(state.favorites.mock.calls[0]![2]).toBe(false)
        expect(state.nfts.mock.calls[0]![2]).toBe(false)
        expect(result.current.isPrivacyMode).toBe(true)
    })

    it('has accounts when the portfolio chain has a signing account', () => {
        const { result, rerender } = renderHook(() => useWatchStateSources())
        expect(result.current.hasAccounts).toBe(true)

        state.accountsByChain['chain-of-balanceHistory'] = []
        rerender()

        expect(result.current.hasAccounts).toBe(false)
    })

    it('describes the network from the portfolio chain and the deployment', () => {
        const { result, rerender } = renderHook(() => useWatchStateSources())
        expect(result.current.network).toEqual({
            isMainnet: true,
            label: 'label:testnet',
        })

        state.deployment = 'developer'
        rerender()

        expect(result.current.network.isMainnet).toBe(false)
    })

    it('passes the USD to preferred currency rate as a multiplier', () => {
        const { result, rerender } = renderHook(() => useWatchStateSources())
        expect(result.current.currencyCode).toBe('EUR')
        expect(result.current.usdToPreferred).toEqual(new Decimal(2))

        state.rate = null
        rerender()

        expect(result.current.usdToPreferred).toBeNull()
    })

    it('carries the language and the receive targets', () => {
        const { result } = renderHook(() => useWatchStateSources())

        expect(result.current.locale).toBe('pt-BR')
        expect(result.current.receive).toEqual([
            {
                address: 'ADDR1',
                name: 'Main',
                paymentUri: 'algorand://ADDR1',
                chain: null,
            },
        ])
    })

    // The keys are read by the Swift watch app, so renaming one blanks a label.
    it('translates every label the watch app reads', () => {
        const { result } = renderHook(() => useWatchStateSources())

        expect(result.current.strings).toEqual({
            requests: 'watch.requests',
            allCaughtUp: 'watch.all_caught_up',
            reviewOnIphone: 'watch.review_on_iphone',
            holdToApprove: 'watch.hold_to_approve',
            approve: 'watch.approve',
            reject: 'watch.reject',
            approved: 'watch.approved',
            rejected: 'watch.rejected',
            failed: 'watch.failed',
            changed: 'watch.changed',
            openPhone: 'watch.open_phone',
            readOnly: 'watch.read_only',
            from: 'watch.from',
            to: 'watch.to',
            fee: 'watch.fee',
            sharedAccountRequest: 'watch.shared_account_request',
            dappRequest: 'watch.dapp_request',
            receive: 'watch.receive',
            favorites: 'watch.favorites',
            favoritesEmpty: 'watch.favorites_empty',
            nfts: 'watch.nfts',
            nftsEmpty: 'watch.nfts_empty',
            privacy: 'watch.privacy',
            priceAlert: 'watch.price_alert',
            portfolio: 'portfolio.title',
            last24Hours: 'portfolio.last_24_hours',
            updated: 'widgets.updated',
        })
    })
})
