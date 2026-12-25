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
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { Decimal } from 'decimal.js'
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
    type ChainDescriptor,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    accountValueKey,
    type AccountChains,
    type AccountValueKey,
} from '../../models'
import type { WalletAccount } from '../../models/accounts'
import { useAccountValueTotalsQuery } from '../useAccountValueTotalsQuery'
import { testAccount } from '../../__tests__/accountFactory'
import { TESTNET_SCOPE } from '../../__tests__/fakeAccountsChain'
import { useAccountChainStateStore } from '../../store/accountChainState'
import { useHoldingsRefreshStore } from '../../store/holdingsRefresh'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const valueKey = (address: string, chainId: ChainId = 'algorand') =>
    accountValueKey(chainId, address)

const mockGetAccountPortfolioTotals = vi.fn()
const mockEnsureAccountFetched = vi.fn()
const capability = vi.hoisted(() => ({ pricing: true }))

vi.mock('../../db', () => ({
    getAccountPortfolioTotals: (...args: unknown[]) =>
        mockGetAccountPortfolioTotals(...args),
}))

vi.mock('../../sync/account-syncer', () => ({
    ensureAccountFetched: (...args: unknown[]) =>
        mockEnsureAccountFetched(...args),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useChainCapabilityCheck:
        () =>
        ({ chain }: { chain?: { chainId: ChainId; capability: string } }) => {
            // Like the real registry: asking an unregistered chain throws.
            if (
                chain &&
                getProvider().chains.list().length > 0 &&
                !getProvider().chains.has(chain.chainId)
            ) {
                throw new Error(`${chain.chainId} is not registered`)
            }
            return chain?.capability === 'pricing' ? capability.pricing : true
        },
}))

const createWrapper = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    return ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
}

const makeAccount = (address: string): WalletAccount =>
    testAccount('local', address, { id: address, name: address })

const totals = (
    nativeAmount: number,
    nonNativeUsd: number,
    nativeUsdPrice: number | null = 2,
) => ({
    nativeAmount: new Decimal(nativeAmount),
    nativeUsdPrice:
        nativeUsdPrice === null ? null : new Decimal(nativeUsdPrice),
    nonNativeUsdValue: new Decimal(nonNativeUsd),
    holdingsCount: 2,
    missingMetadataCount: 0,
})

describe('useAccountValueTotalsQuery', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        capability.pricing = true
        mockEnsureAccountFetched.mockResolvedValue(undefined)
        useHoldingsRefreshStore.getState().resetState()
        useAccountChainStateStore.getState().resetState()
    })

    it('derives per-account and portfolio values from the SQL totals', async () => {
        mockGetAccountPortfolioTotals.mockImplementation(
            ({ accountAddress }: { accountAddress: string }) =>
                accountAddress === 'A1'
                    ? Promise.resolve(totals(10, 20))
                    : Promise.resolve(totals(0, 4)),
        )

        const { result } = renderHook(
            () =>
                useAccountValueTotalsQuery(
                    [makeAccount('A1'), makeAccount('A2')],
                    SCOPE,
                ),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isPending).toBe(false))

        // A1: usd = 20 + 10×2 = 40; native = 10 + 20/2 = 20
        const a1 = result.current.accountValueTotals.get(valueKey('A1'))
        expect(a1?.usdValue).toEqual(new Decimal(40))
        expect(a1?.nativeValue).toEqual(new Decimal(20))
        // A2: usd = 4; native = 4/2 = 2
        const a2 = result.current.accountValueTotals.get(valueKey('A2'))
        expect(a2?.usdValue).toEqual(new Decimal(4))
        expect(a2?.nativeValue).toEqual(new Decimal(2))

        expect(result.current.portfolioNativeValue).toEqual(new Decimal(22))
        expect(result.current.portfolioUsdValue).toEqual(new Decimal(44))
    })

    it('sums the 24h price move across accounts and reads it over the value a day ago', async () => {
        mockGetAccountPortfolioTotals.mockImplementation(
            ({ accountAddress }: { accountAddress: string }) =>
                Promise.resolve({
                    ...totals(0, 10),
                    nonNativeUsdChange24h: new Decimal(
                        accountAddress === 'A1' ? 2 : -1,
                    ),
                    nonNativeUsdValueWithChange24h: new Decimal(10),
                }),
        )

        const { result } = renderHook(
            () =>
                useAccountValueTotalsQuery(
                    [makeAccount('A1'), makeAccount('A2')],
                    SCOPE,
                ),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isPending).toBe(false))

        // +$1 on $20 now: $19 a day ago.
        expect(result.current.portfolioFiatChange24h).toEqual({
            usdChange: new Decimal(1),
            percentage: new Decimal(1).div(19).times(100),
        })
    })

    it('has no portfolio 24h change when no holding has one stored', async () => {
        mockGetAccountPortfolioTotals.mockResolvedValue(totals(10, 20))

        const { result } = renderHook(
            () => useAccountValueTotalsQuery([makeAccount('A1')], SCOPE),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.portfolioFiatChange24h).toBeNull()
    })

    it('falls back to the raw native amount when no native price is known on a single-chain wallet', async () => {
        mockGetAccountPortfolioTotals.mockResolvedValue(totals(7, 30, null))

        const { result } = renderHook(
            () => useAccountValueTotalsQuery([makeAccount('A1')], SCOPE),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(
            result.current.accountValueTotals.get(valueKey('A1'))?.nativeValue,
        ).toEqual(new Decimal(7))
    })

    it('returns empty data when no accounts provided', () => {
        const { result } = renderHook(
            () => useAccountValueTotalsQuery([], SCOPE),
            {
                wrapper: createWrapper(),
            },
        )

        expect(result.current.accountValueTotals.size).toBe(0)
        expect(result.current.isPending).toBe(false)
        expect(result.current.nativeTotalSources).toEqual([])
        expect(result.current.fiatTotalSources).toEqual([])
    })

    it('keeps the result referentially stable across renders with a fresh but equal accounts array', async () => {
        mockGetAccountPortfolioTotals.mockResolvedValue(totals(1, 1))

        const { result, rerender } = renderHook(
            ({ accounts }: { accounts: WalletAccount[] }) =>
                useAccountValueTotalsQuery(accounts, SCOPE),
            {
                wrapper: createWrapper(),
                initialProps: { accounts: [makeAccount('A1')] },
            },
        )
        await waitFor(() => expect(result.current.isPending).toBe(false))

        const first = result.current.accountValueTotals
        rerender({ accounts: [makeAccount('A1')] })

        expect(result.current.accountValueTotals).toBe(first)
    })

    describe('fiatValue', () => {
        const renderTotals = async () => {
            const hook = renderHook(
                () => useAccountValueTotalsQuery([makeAccount('A1')], SCOPE),
                { wrapper: createWrapper() },
            )
            await waitFor(() =>
                expect(hook.result.current.isPending).toBe(false),
            )
            return hook
        }
        const a1 = (r: {
            current: { accountValueTotals: Map<AccountValueKey, unknown> }
        }) =>
            r.current.accountValueTotals.get(valueKey('A1')) as {
                fiatValue: Decimal | null
                usdValue: Decimal | null
                nativeValue: Decimal
            }

        it('equals usdValue when the native price is known', async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    accountAddress === 'A1'
                        ? Promise.resolve(totals(10, 20))
                        : Promise.resolve(totals(0, 4)),
            )

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), makeAccount('A2')],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            const map = result.current.accountValueTotals
            expect(map.get(valueKey('A1'))?.fiatValue).toEqual(new Decimal(40))
            expect(map.get(valueKey('A2'))?.fiatValue).toEqual(new Decimal(4))
        })

        it('is null when native is held and unpriced, leaving the existing values alone', async () => {
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(7, 30, null))

            const { result } = await renderTotals()

            expect(a1(result).fiatValue).toBeNull()
            expect(a1(result).nativeValue).toEqual(new Decimal(7))
            expect(a1(result).usdValue).toBeNull()
        })

        it('is a Decimal when no native is held and it is unpriced', async () => {
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(0, 30, null))

            const { result } = await renderTotals()

            expect(a1(result).fiatValue).toEqual(new Decimal(30))
        })
    })

    describe('when the first read of an account failed', () => {
        const setFailed = (address: string, hasFailed: boolean) => {
            const store = useHoldingsRefreshStore.getState()
            store.setHoldingsRefreshFailed(SCOPE, address, hasFailed)
            store.setFirstReadFailed(SCOPE, address, hasFailed)
        }
        const renderTwo = async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    Promise.resolve(
                        totals(accountAddress === 'A1' ? 10 : 0, 0),
                    ),
            )
            const hook = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), makeAccount('A2')],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() =>
                expect(hook.result.current.isPending).toBe(false),
            )
            return hook
        }

        it('leaves its placeholder zero out of the portfolio total and says so, until a read lands', async () => {
            setFailed('A2', true)
            const { result } = await renderTwo()

            const failed = result.current.accountValueTotals.get(valueKey('A2'))
            expect(failed?.fiatValue).toBeNull()
            expect(failed?.nativeValue).toBeNull()
            expect(failed?.usdValue).toBeNull()
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(20))
            expect(result.current.isPortfolioFiatValuePartial).toBe(true)

            act(() => setFailed('A2', false))

            expect(
                result.current.accountValueTotals.get(valueKey('A2'))
                    ?.fiatValue,
            ).toEqual(new Decimal(0))
            expect(result.current.isPortfolioFiatValuePartial).toBe(false)
        })

        it('keeps the real zero of another account on the same chain', async () => {
            setFailed('A1', true)
            const { result } = await renderTwo()

            expect(
                result.current.accountValueTotals.get(valueKey('A2'))
                    ?.fiatValue,
            ).toEqual(new Decimal(0))
        })

        it('leaves the placeholder zero out when discovery already recorded who signs for the account', async () => {
            useAccountChainStateStore
                .getState()
                .setAccountChainState(SCOPE, 'A2', {
                    family: 'algorand',
                    authAddress: 'A1',
                    minBalance: new Decimal(0),
                    status: 'Offline',
                    totalAssetsOptedIn: 0,
                    totalCreatedAssets: 0,
                    totalAppsOptedIn: 0,
                })
            setFailed('A2', true)
            const { result } = await renderTwo()

            expect(
                result.current.accountValueTotals.get(valueKey('A2'))
                    ?.fiatValue,
            ).toBeNull()
            expect(result.current.isPortfolioFiatValuePartial).toBe(true)
        })

        it('keeps the zero of an account that was read before its refresh failed', async () => {
            useHoldingsRefreshStore
                .getState()
                .setHoldingsRefreshFailed(SCOPE, 'A2', true)
            const { result } = await renderTwo()

            expect(result.current.isPortfolioFiatValuePartial).toBe(false)
        })

        it('has no portfolio total when nothing was read', async () => {
            setFailed('A1', true)
            setFailed('A2', true)
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(0, 0))
            const { result } = renderHook(
                () => useAccountValueTotalsQuery([makeAccount('A2')], SCOPE),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(result.current.portfolioFiatValue).toBeNull()
        })
    })

    describe('on a chain with no price source', () => {
        it('keeps usdValue a Decimal while an unpriced native balance is still unknown fiat', async () => {
            capability.pricing = false
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(7, 30, null))

            const { result } = renderHook(
                () => useAccountValueTotalsQuery([makeAccount('A1')], SCOPE),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            const total = result.current.accountValueTotals.get(valueKey('A1'))
            expect(total?.usdValue).toEqual(new Decimal(30))
            expect(total?.fiatValue).toBeNull()
        })
    })

    describe('with a second chain registered', () => {
        const ALL_ON = Object.fromEntries(
            CHAIN_CAPABILITIES.map(capability => [capability, true]),
        ) as ChainCapabilities
        const ethereumAccount: WalletAccount = {
            id: 'eth',
            custody: { kind: 'watch' },
            chains: { ethereum: { address: '0xE' } },
        }

        beforeEach(() => {
            for (const id of ['algorand', 'ethereum']) {
                getProvider().chains.register(
                    {
                        id,
                        networks: [
                            {
                                id: 'mainnet',
                                tier: 'mainnet',
                                isDefaultForTier: true,
                            },
                        ],
                    } as unknown as ChainDescriptor,
                    ALL_ON,
                )
            }
        })

        it('values it on its own chain and sums fiat across chains, native only on the scope chain', async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    accountAddress === 'A1'
                        ? Promise.resolve(totals(10, 20))
                        : Promise.resolve(totals(1, 0, 3000)),
            )

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), ethereumAccount],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(mockGetAccountPortfolioTotals).toHaveBeenCalledWith({
                accountAddress: '0xE',
                scope: expect.objectContaining({ chainId: 'ethereum' }),
            })
            expect(
                result.current.accountValueTotals.get(
                    valueKey('0xE', 'ethereum'),
                )?.fiatValue,
            ).toEqual(new Decimal(3000))
            // A1: native 10 + 20/2 = 20 ALGO; the ETH balance doesn't add.
            expect(result.current.portfolioNativeValue).toEqual(new Decimal(20))
            expect(result.current.portfolioUsdValue).toEqual(new Decimal(40))
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(3040))
            expect(result.current.isPortfolioFiatValuePartial).toBe(false)
        })

        it('keeps an EVM chain sharing its address with another from overwriting it', async () => {
            getProvider().chains.register(
                {
                    id: 'base',
                    networks: [
                        {
                            id: 'mainnet',
                            tier: 'mainnet',
                            isDefaultForTier: true,
                        },
                    ],
                } as unknown as ChainDescriptor,
                ALL_ON,
            )
            const sharedAddress: WalletAccount = {
                ...ethereumAccount,
                chains: {
                    ethereum: { address: '0xE' },
                    base: { address: '0xE' },
                } as unknown as AccountChains,
            }
            mockGetAccountPortfolioTotals.mockImplementation(
                ({
                    accountAddress,
                    scope,
                }: {
                    accountAddress: string
                    scope: ChainScope
                }) =>
                    Promise.resolve(
                        accountAddress === 'A1'
                            ? totals(10, 20)
                            : scope.chainId === 'ethereum'
                              ? totals(1, 0, 3000)
                              : totals(0, 0, 3000),
                    ),
            )

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), sharedAddress],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(
                result.current.accountValueTotals.get(
                    valueKey('0xE', 'ethereum'),
                )?.fiatValue,
            ).toEqual(new Decimal(3000))
            expect(
                result.current.accountValueTotals.get(valueKey('0xE', 'base'))
                    ?.fiatValue,
            ).toEqual(new Decimal(0))
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(3040))
        })

        it('lists the addresses each total sums: the scope chain for native, every chain for fiat', async () => {
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(1, 0, 3000))

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), ethereumAccount],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(result.current.nativeTotalSources).toEqual([
                { address: 'A1', scope: SCOPE },
            ])
            expect(result.current.fiatTotalSources).toEqual([
                { address: 'A1', scope: SCOPE },
                {
                    address: '0xE',
                    scope: { chainId: 'ethereum', networkId: 'mainnet' },
                },
            ])
        })

        const renderWithEthereum = async (
            algorandTotals: ReturnType<typeof totals>,
            ethereumTotals: ReturnType<typeof totals>,
        ) => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    Promise.resolve(
                        accountAddress === 'A1'
                            ? algorandTotals
                            : ethereumTotals,
                    ),
            )
            const hook = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), ethereumAccount],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() =>
                expect(hook.result.current.isPending).toBe(false),
            )
            return hook
        }

        it('sums the priced accounts and flags the total when one is unpriced', async () => {
            const { result } = await renderWithEthereum(
                totals(10, 20),
                totals(1, 0, null),
            )

            expect(
                result.current.accountValueTotals.get(
                    valueKey('0xE', 'ethereum'),
                )?.fiatValue,
            ).toBeNull()
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(40))
            expect(result.current.isPortfolioFiatValuePartial).toBe(true)
        })

        it('leaves the fiat total unknown when nothing held is priced', async () => {
            const { result } = await renderWithEthereum(
                totals(1, 0, null),
                totals(1, 0, null),
            )

            expect(result.current.portfolioFiatValue).toBeNull()
            expect(result.current.isPortfolioFiatValuePartial).toBe(false)
        })

        it('keeps a real zero total for unpriced chains holding nothing', async () => {
            const { result } = await renderWithEthereum(
                totals(0, 0, null),
                totals(0, 0, null),
            )

            expect(result.current.portfolioFiatValue).toEqual(new Decimal(0))
            expect(result.current.isPortfolioFiatValuePartial).toBe(false)
        })

        it('counts the priced tokens of an account whose native balance is unpriced', async () => {
            const { result } = await renderWithEthereum(
                totals(10, 20),
                totals(1, 25, null),
            )

            expect(
                result.current.accountValueTotals.get(
                    valueKey('0xE', 'ethereum'),
                )?.fiatValue,
            ).toBeNull()
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(65))
            expect(result.current.isPortfolioFiatValuePartial).toBe(true)
        })

        it('leaves the native total unknown, not ASA-less, while the ALGO price is unloaded and no Ethereum account exists', async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    accountAddress === 'A1'
                        ? Promise.resolve(totals(0.1, 500, null))
                        : Promise.resolve(totals(5, 0, null)),
            )

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), makeAccount('A2')],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(
                result.current.accountValueTotals.get(valueKey('A1'))
                    ?.nativeValue,
            ).toBeNull()
            // No non-native holdings, so nothing is missing from it.
            expect(
                result.current.accountValueTotals.get(valueKey('A2'))
                    ?.nativeValue,
            ).toEqual(new Decimal(5))
            expect(result.current.portfolioNativeValue).toBeNull()
        })

        it('values an account derived on both chains on each of them', async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    accountAddress === 'A1'
                        ? Promise.resolve(totals(10, 20))
                        : Promise.resolve(totals(1, 0, 3000)),
            )
            const bothChains: WalletAccount = {
                ...makeAccount('A1'),
                chains: {
                    algorand: { address: 'A1' },
                    ethereum: { address: '0xE' },
                },
            }

            const { result } = renderHook(
                () => useAccountValueTotalsQuery([bothChains], SCOPE),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(
                result.current.accountValueTotals.get(
                    valueKey('0xE', 'ethereum'),
                )?.fiatValue,
            ).toEqual(new Decimal(3000))
            expect(result.current.portfolioNativeValue).toEqual(new Decimal(20))
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(3040))
        })

        it('drops a chain un-registered while the hook stays mounted instead of throwing', async () => {
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    accountAddress === 'A1'
                        ? Promise.resolve(totals(10, 20))
                        : Promise.resolve(totals(1, 0, 3000)),
            )
            const { result, rerender } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1'), ethereumAccount],
                        SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            getProvider().chains.reset()
            getProvider().chains.register(
                {
                    id: 'algorand',
                    networks: [
                        {
                            id: 'mainnet',
                            tier: 'mainnet',
                            isDefaultForTier: true,
                        },
                    ],
                } as unknown as ChainDescriptor,
                ALL_ON,
            )
            rerender()

            await waitFor(() =>
                expect(
                    result.current.accountValueTotals.has(
                        valueKey('0xE', 'ethereum'),
                    ),
                ).toBe(false),
            )
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(40))
        })

        it('sums what is priced, flagged as partial, while the ALGO price is unloaded', async () => {
            const { result } = await renderWithEthereum(
                totals(1, 5, null),
                totals(1, 0, 3000),
            )

            expect(
                result.current.accountValueTotals.get(valueKey('A1'))
                    ?.fiatValue,
            ).toBeNull()
            expect(result.current.portfolioFiatValue).toEqual(new Decimal(3005))
            expect(result.current.isPortfolioFiatValuePartial).toBe(true)
        })
    })

    describe('network tiers', () => {
        const SECOND_CHAIN_ID = 'ethereum' as ChainId
        const SECOND_CHAIN_TEST_SCOPE: ChainScope = {
            chainId: SECOND_CHAIN_ID,
            networkId: 'sepolia',
        }

        const registerChain = (chainId: ChainId, testNetworkId: string) =>
            getProvider().chains.register(
                {
                    id: chainId,
                    networks: [
                        {
                            id: 'mainnet',
                            tier: 'mainnet',
                            isDefaultForTier: true,
                        },
                        {
                            id: testNetworkId,
                            tier: 'testnet',
                            isDefaultForTier: true,
                        },
                    ],
                } as unknown as ChainDescriptor,
                Object.fromEntries(
                    CHAIN_CAPABILITIES.map(capability => [capability, false]),
                ) as ChainCapabilities,
            )

        const registerBothChains = () => {
            registerChain(SCOPE.chainId, TESTNET_SCOPE.networkId)
            registerChain(SECOND_CHAIN_ID, SECOND_CHAIN_TEST_SCOPE.networkId)
        }

        const makeSecondChainAccount = (address: string): WalletAccount =>
            testAccount('watch', address, {
                id: address,
                chains: {
                    [SECOND_CHAIN_ID]: { address },
                } as unknown as AccountChains,
            })

        beforeEach(() => {
            mockGetAccountPortfolioTotals.mockResolvedValue(totals(10, 20))
        })

        it("leaves a lone chain's test network out of the fiat total", async () => {
            registerChain(SCOPE.chainId, TESTNET_SCOPE.networkId)

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1')],
                        TESTNET_SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(result.current.hasFiatTotal).toBe(false)
            expect(result.current.portfolioUsdValue).toEqual(new Decimal(0))
            expect(
                result.current.accountValueTotals.get(valueKey('A1'))?.usdValue,
            ).toEqual(new Decimal(40))
            expect(result.current.portfolioNativeValue).toEqual(new Decimal(20))
        })

        it("keeps a lone chain's mainnet fiat total", async () => {
            registerChain(SCOPE.chainId, TESTNET_SCOPE.networkId)

            const { result } = renderHook(
                () => useAccountValueTotalsQuery([makeAccount('A1')], SCOPE),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(result.current.hasFiatTotal).toBe(true)
            expect(result.current.portfolioUsdValue).toEqual(new Decimal(40))
        })

        it('counts mainnet scopes and leaves test-tier scopes out of the fiat total', async () => {
            registerBothChains()

            const { result } = renderHook(
                () => ({
                    mainnet: useAccountValueTotalsQuery(
                        [makeAccount('A1')],
                        SCOPE,
                    ),
                    testTier: useAccountValueTotalsQuery(
                        [makeSecondChainAccount('E1')],
                        SECOND_CHAIN_TEST_SCOPE,
                    ),
                }),
                { wrapper: createWrapper() },
            )
            await waitFor(() => {
                expect(result.current.mainnet.isPending).toBe(false)
                expect(result.current.testTier.isPending).toBe(false)
            })

            const { mainnet, testTier } = result.current
            expect(mainnet.hasFiatTotal).toBe(true)
            expect(mainnet.portfolioUsdValue).toEqual(new Decimal(40))
            expect(testTier.hasFiatTotal).toBe(false)
            expect(testTier.portfolioUsdValue).toEqual(new Decimal(0))
            expect(
                testTier.accountValueTotals.get(valueKey('E1', SECOND_CHAIN_ID))
                    ?.usdValue,
            ).toEqual(new Decimal(40))
            expect(testTier.portfolioNativeValue).toEqual(new Decimal(20))
        })

        it('leaves the test network of the first chain out with a second chain registered', async () => {
            registerBothChains()

            const { result } = renderHook(
                () =>
                    useAccountValueTotalsQuery(
                        [makeAccount('A1')],
                        TESTNET_SCOPE,
                    ),
                { wrapper: createWrapper() },
            )
            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(result.current.hasFiatTotal).toBe(false)
            expect(result.current.portfolioUsdValue).toEqual(new Decimal(0))
        })

        it('leaves a second chain on its test network out of the cross-chain fiat total', async () => {
            registerBothChains()
            // The Algorand scope is passed in; the second chain follows the
            // wallet's selection, which this puts on its test network.
            useNetworkStore.getState().setMode('developer')

            try {
                const { result } = renderHook(
                    () =>
                        useAccountValueTotalsQuery(
                            [makeAccount('A1'), makeSecondChainAccount('E1')],
                            SCOPE,
                        ),
                    { wrapper: createWrapper() },
                )
                await waitFor(() =>
                    expect(result.current.isPending).toBe(false),
                )

                expect(mockGetAccountPortfolioTotals).toHaveBeenCalledWith({
                    accountAddress: 'E1',
                    scope: SECOND_CHAIN_TEST_SCOPE,
                })
                expect(
                    result.current.accountValueTotals.get(
                        valueKey('E1', SECOND_CHAIN_ID),
                    )?.fiatValue,
                ).toEqual(new Decimal(40))
                expect(result.current.portfolioFiatValue).toEqual(
                    new Decimal(40),
                )
            } finally {
                useNetworkStore.getState().setMode('live')
            }
        })

        it('leaves a test-tier chain out of the fiat sources but keeps it in the native ones', async () => {
            registerBothChains()
            useNetworkStore.getState().setMode('developer')

            try {
                const { result } = renderHook(
                    () =>
                        useAccountValueTotalsQuery(
                            [makeAccount('A1'), makeSecondChainAccount('E1')],
                            SCOPE,
                        ),
                    { wrapper: createWrapper() },
                )
                await waitFor(() =>
                    expect(result.current.isPending).toBe(false),
                )

                expect(result.current.fiatTotalSources).toEqual([
                    { address: 'A1', scope: SCOPE },
                ])
                expect(result.current.nativeTotalSources).toEqual([
                    { address: 'A1', scope: SCOPE },
                ])
            } finally {
                useNetworkStore.getState().setMode('live')
            }
        })

        it('does not flag the total for an unpriced account on a test network it leaves out', async () => {
            registerBothChains()
            useNetworkStore.getState().setMode('developer')
            mockGetAccountPortfolioTotals.mockImplementation(
                ({ accountAddress }: { accountAddress: string }) =>
                    Promise.resolve(
                        accountAddress === 'A1'
                            ? totals(10, 20)
                            : totals(1, 0, null),
                    ),
            )

            try {
                const { result } = renderHook(
                    () =>
                        useAccountValueTotalsQuery(
                            [makeAccount('A1'), makeSecondChainAccount('E1')],
                            SCOPE,
                        ),
                    { wrapper: createWrapper() },
                )
                await waitFor(() =>
                    expect(result.current.isPending).toBe(false),
                )

                expect(
                    result.current.accountValueTotals.get(
                        valueKey('E1', SECOND_CHAIN_ID),
                    )?.fiatValue,
                ).toBeNull()
                expect(result.current.portfolioFiatValue).toEqual(
                    new Decimal(40),
                )
                expect(result.current.isPortfolioFiatValuePartial).toBe(false)
            } finally {
                useNetworkStore.getState().setMode('live')
            }
        })

        it('has no fiat total for an empty account list on a test-tier scope', () => {
            registerBothChains()

            const { result } = renderHook(
                () => useAccountValueTotalsQuery([], SECOND_CHAIN_TEST_SCOPE),
                { wrapper: createWrapper() },
            )

            expect(result.current.hasFiatTotal).toBe(false)
            expect(result.current.portfolioUsdValue).toEqual(new Decimal(0))
        })
    })
})
