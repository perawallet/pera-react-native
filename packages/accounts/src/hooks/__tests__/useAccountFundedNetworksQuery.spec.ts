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

// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import React from 'react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
    type ChainDescriptor,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    useAccountFundedNetworksQuery,
    useFundedAccountIdsQuery,
} from '../useAccountFundedNetworksQuery'
import {
    accountsChainAdapters,
    type AccountsChainAdapter,
} from '../../chain-adapter'
import { useHoldingsRefreshStore } from '../../store/holdingsRefresh'

import type { WalletAccount } from '../../models'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const accountOn = (chains: WalletAccount['chains']): WalletAccount => ({
    id: 'account',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
    chains,
})

const ALGORAND_ONLY = accountOn({
    algorand: { address: 'ADDR1', keyPairId: 'kp' },
})

const UNIVERSAL = accountOn({
    algorand: { address: 'ADDR1', keyPairId: 'kp' },
    ethereum: { address: '0xabc', keyPairId: 'kp' },
    base: { address: '0xabc', keyPairId: 'kp' },
})

const ALL_ON = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, true]),
) as ChainCapabilities

const registerChains = (...ids: string[]) => {
    for (const id of ids) {
        getProvider().chains.register(
            {
                id,
                networks: [
                    { id: 'mainnet', tier: 'mainnet', isDefaultForTier: true },
                ],
            } as unknown as ChainDescriptor,
            ALL_ON,
        )
    }
}

const mockGetAccountFundedNetworks = vi.fn()
const mockGetAccountChainStateRow = vi.fn(
    (_params: { accountAddress: string; scope: ChainScope }) =>
        Promise.resolve<unknown>({}),
)
vi.mock('../../db', () => ({
    getAccountChainStateRow: (
        params: Parameters<typeof mockGetAccountChainStateRow>[0],
    ) => mockGetAccountChainStateRow(params),
    getAccountFundedNetworks: (...args: unknown[]) =>
        mockGetAccountFundedNetworks(...args),
}))

const mockEnsureAccountFetched = vi.fn(() => Promise.resolve())
vi.mock('../../sync/account-syncer', () => ({
    ensureAccountFetched: (...args: unknown[]) =>
        mockEnsureAccountFetched(...(args as [])),
}))

const wrapper = () => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    return ({ children }: { children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client }, children)
}

describe('useAccountFundedNetworksQuery', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetAccountChainStateRow.mockResolvedValue({})
        registerChains('algorand', 'ethereum', 'base')
    })

    afterEach(() => {
        onlineManager.setOnline(true)
        getProvider().chains.reset()
    })

    it('reads funding across every network, not only the selected one', async () => {
        mockGetAccountFundedNetworks.mockResolvedValue(['algorand/testnet'])

        const { result } = renderHook(
            () => useAccountFundedNetworksQuery(ALGORAND_ONLY, SCOPE),
            { wrapper: wrapper() },
        )

        expect(result.current.isPending).toBe(true)
        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.isFunded).toBe(true)
        expect(result.current.fundedNetworks).toEqual(['algorand/testnet'])
        expect(mockGetAccountFundedNetworks).toHaveBeenCalledWith({
            accountAddress: 'ADDR1',
            chainId: 'algorand',
        })
        // Only the selected network can be force-fetched; the rest are whatever
        // earlier syncs persisted.
        expect(mockEnsureAccountFetched).toHaveBeenCalledWith('ADDR1', SCOPE)
    })

    it('counts a balance held only on another chain of the account', async () => {
        mockGetAccountFundedNetworks.mockImplementation(
            ({ chainId }: { chainId: string }) =>
                Promise.resolve(chainId === 'base' ? ['base/mainnet'] : []),
        )

        const { result } = renderHook(
            () => useAccountFundedNetworksQuery(UNIVERSAL, SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.isFunded).toBe(true)
        expect(result.current.fundedNetworks).toEqual(['base/mainnet'])
        // Ethereum and Base share an address, so each chain is read on its own.
        expect(mockGetAccountFundedNetworks).toHaveBeenCalledWith({
            accountAddress: '0xabc',
            chainId: 'ethereum',
        })
        expect(mockGetAccountFundedNetworks).toHaveBeenCalledWith({
            accountAddress: '0xabc',
            chainId: 'base',
        })
        expect(mockEnsureAccountFetched).toHaveBeenCalledTimes(1)
        expect(mockEnsureAccountFetched).toHaveBeenCalledWith('ADDR1', SCOPE)
    })

    it('serves from SQLite while offline', async () => {
        onlineManager.setOnline(false)
        mockGetAccountFundedNetworks.mockResolvedValue([])

        const { result } = renderHook(
            () => useAccountFundedNetworksQuery(ALGORAND_ONLY, SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.isFunded).toBe(false)
    })

    it('does not query without an account', () => {
        const { result } = renderHook(
            () => useAccountFundedNetworksQuery(undefined, SCOPE),
            { wrapper: wrapper() },
        )

        expect(result.current.isFunded).toBe(false)
        expect(result.current.isPending).toBe(false)
        expect(mockGetAccountFundedNetworks).not.toHaveBeenCalled()
    })
})

describe('useFundedAccountIdsQuery', () => {
    const accountWith = (
        id: string,
        chains: WalletAccount['chains'],
    ): WalletAccount => ({ ...accountOn(chains), id })

    const first = accountWith('first', {
        algorand: { address: 'ADDR1', keyPairId: 'kp' },
    })
    const second = accountWith('second', {
        algorand: { address: 'ADDR2', keyPairId: 'kp' },
    })
    const third = accountWith('third', {
        algorand: { address: 'ADDR3', keyPairId: 'kp' },
        ethereum: { address: '0xabc', keyPairId: 'kp' },
    })

    beforeEach(() => {
        vi.clearAllMocks()
        mockGetAccountChainStateRow.mockResolvedValue({})
        registerChains('algorand', 'ethereum')
    })

    afterEach(() => {
        getProvider().chains.reset()
        accountsChainAdapters.reset()
        useHoldingsRefreshStore.getState().resetState()
    })

    it('returns only the funded accounts, in input order', async () => {
        mockGetAccountFundedNetworks.mockImplementation(
            ({ accountAddress }: { accountAddress: string }) =>
                Promise.resolve(
                    accountAddress === 'ADDR1' || accountAddress === 'ADDR3'
                        ? ['algorand/mainnet']
                        : [],
                ),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([third, second, first], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.fundedAccountIds).toEqual(['third', 'first'])
    })

    it('counts an account funded only on another chain', async () => {
        mockGetAccountFundedNetworks.mockImplementation(
            ({ chainId }: { chainId: string }) =>
                Promise.resolve(
                    chainId === 'ethereum' ? ['ethereum/mainnet'] : [],
                ),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first, third], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.fundedAccountIds).toEqual(['third'])
    })

    it('reports the accounts whose read failed apart from the funded ones', async () => {
        mockGetAccountFundedNetworks.mockImplementation(
            ({ accountAddress }: { accountAddress: string }) =>
                accountAddress === 'ADDR2'
                    ? Promise.reject(new Error('read failed'))
                    : Promise.resolve(['algorand/mainnet']),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first, second], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.fundedAccountIds).toEqual(['first'])
        expect(result.current.failedAccountIds).toEqual(['second'])
    })

    it('reports an account whose balance was never read on the active network', async () => {
        mockGetAccountFundedNetworks.mockResolvedValue([])
        mockGetAccountChainStateRow.mockImplementation(({ accountAddress }) =>
            Promise.resolve(accountAddress === 'ADDR2' ? undefined : {}),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first, second], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.fundedAccountIds).toEqual([])
        expect(result.current.failedAccountIds).toEqual(['second'])
    })

    it('reports an account whose balance was never read on another chain', async () => {
        mockGetAccountFundedNetworks.mockResolvedValue([])
        mockGetAccountChainStateRow.mockImplementation(({ scope }) =>
            Promise.resolve(scope.chainId === 'ethereum' ? undefined : {}),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first, third], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.failedAccountIds).toEqual(['third'])
    })

    it('reports an account whose stored row says its tokens were never all read', async () => {
        accountsChainAdapters.register({
            chainId: 'ethereum',
            hasUnreadHoldings: (state: { tokenList?: string }) =>
                state.tokenList === undefined,
        } as unknown as AccountsChainAdapter)
        mockGetAccountFundedNetworks.mockResolvedValue([])
        const lookUp = async (chainData: object) => {
            mockGetAccountChainStateRow.mockResolvedValue({ chainData })
            const { result } = renderHook(
                () => useFundedAccountIdsQuery([first, third], SCOPE),
                { wrapper: wrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))
            return result.current.failedAccountIds
        }

        expect(await lookUp({})).toEqual(['third'])
        expect(await lookUp({ tokenList: 'read' })).toEqual([])
    })

    it('reports an account until a read that missed its tokens is made good', async () => {
        mockGetAccountFundedNetworks.mockResolvedValue([])
        const setFailed = (hasFailed: boolean) =>
            useHoldingsRefreshStore
                .getState()
                .setHoldingsRefreshFailed(
                    { chainId: 'ethereum', networkId: 'mainnet' },
                    '0xabc',
                    hasFailed,
                )
        setFailed(true)

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first, third], SCOPE),
            { wrapper: wrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.failedAccountIds).toEqual(['third'])

        act(() => setFailed(false))

        expect(result.current.failedAccountIds).toEqual([])
    })

    it('stays pending until the reads settle', async () => {
        let release: (networks: string[]) => void = () => {}
        mockGetAccountFundedNetworks.mockReturnValue(
            new Promise<string[]>(resolve => {
                release = resolve
            }),
        )

        const { result } = renderHook(
            () => useFundedAccountIdsQuery([first], SCOPE),
            { wrapper: wrapper() },
        )

        expect(result.current.isPending).toBe(true)
        expect(result.current.fundedAccountIds).toEqual([])

        release(['algorand/mainnet'])
        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.fundedAccountIds).toEqual(['first'])
    })

    it('is empty and not pending without accounts', () => {
        const { result } = renderHook(
            () => useFundedAccountIdsQuery([], SCOPE),
            { wrapper: wrapper() },
        )

        expect(result.current).toEqual({
            fundedAccountIds: [],
            failedAccountIds: [],
            isPending: false,
        })
        expect(mockGetAccountFundedNetworks).not.toHaveBeenCalled()
    })
})
