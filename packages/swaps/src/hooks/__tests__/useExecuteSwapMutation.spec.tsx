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
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'
import { mutationDefaults } from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { SwapChainAdapter } from '../../chain-adapter'
import {
    swapChainAdapters,
    SwapAccountUnsupportedError,
    SwapCosignUnsupportedError,
} from '../../chain-adapter'
import { createSwapOrder, reportSwapOrder } from '../../api'
import { SwapDestinationNotReadyError } from '../../errors'
import type { SwapOrder } from '../../models'
import { registerFakeSwapAdapter } from '../../__tests__/fakeSwapAdapter'
import { makeSwapQuote } from '../../__tests__/swapQuoteFixture'
import { useExecuteSwapMutation } from '../useExecuteSwapMutation'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'testnet' }

const {
    mockAddSignRequest,
    mockCreateSwapOrder,
    mockReportSwapOrder,
    mockRegisterHandoff,
    mockTrackOrder,
    mockRemoveOrder,
    mockSwapAccount,
    mockSwapScope,
    mockAddIncomingToken,
} = vi.hoisted(() => ({
    mockAddIncomingToken: vi.fn(),
    mockTrackOrder: vi.fn(),
    mockRemoveOrder: vi.fn(),
    mockAddSignRequest: vi.fn(),
    mockCreateSwapOrder: vi.fn(),
    mockReportSwapOrder: vi.fn(),
    mockRegisterHandoff: vi.fn(),
    mockSwapAccount: { current: null as WalletAccount | null },
    mockSwapScope: { current: null as ChainScope | null },
}))

const account = (
    address: string,
    custody: WalletAccount['custody'],
): WalletAccount => ({
    id: address,
    custody,
    chains: { algorand: { address } },
})

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAddIncomingTokenMutation: () => ({
        addIncomingToken: mockAddIncomingToken,
    }),
    getSignerFor: (address: string, _accounts: unknown, chainId: string) => ({
        address: `signer-of-${address}-on-${chainId}`,
    }),
}))

vi.mock('../useSwapScope', () => ({
    useSwapAccount: () => mockSwapAccount.current,
    useSwapSourceScope: (selected: WalletAccount | null) =>
        selected === mockSwapAccount.current ? mockSwapScope.current : null,
}))

const { mockExpectLater, mockSigned } = vi.hoisted(() => ({
    mockExpectLater: vi.fn(),
    mockSigned: vi.fn(),
}))

vi.mock('../../analytics', () => ({
    swapFunnel: { expectLater: mockExpectLater, signed: mockSigned },
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    useDeviceIdLookup: () => (deployment: string | null) =>
        `device-${deployment}`,
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    useSigningRequest: () => ({ addSignRequest: mockAddSignRequest }),
}))

vi.mock('../../store', () => ({
    useSwapHandoffStore: (
        selector: (state: {
            registerHandoff: typeof mockRegisterHandoff
        }) => unknown,
    ) => selector({ registerHandoff: mockRegisterHandoff }),
    useSwapTrackingStore: (
        selector: (state: {
            trackOrder: typeof mockTrackOrder
            removeOrder: typeof mockRemoveOrder
        }) => unknown,
    ) => selector({ trackOrder: mockTrackOrder, removeOrder: mockRemoveOrder }),
}))

vi.mock('../../api', () => ({
    createSwapOrder: mockCreateSwapOrder,
    reportSwapOrder: mockReportSwapOrder,
}))

const wrapper = ({ children }: { children: React.ReactNode }) => {
    const queryClient = new QueryClient({
        defaultOptions: { mutations: { ...mutationDefaults } },
    })
    return React.createElement(
        QueryClientProvider,
        { client: queryClient },
        children,
    )
}

const variables = {
    quote: makeSwapQuote({ quoteId: 'q' }),
    signingSource: { name: 'n', description: 'd' },
    onProgress: vi.fn(),
    isCancelled: () => false,
}

describe('useExecuteSwapMutation', () => {
    let executeSwap: SwapChainAdapter['executeSwap']

    beforeEach(() => {
        mockSwapAccount.current = account('SWAPPER', {
            kind: 'local',
            seed: null,
        })
        mockSwapScope.current = SCOPE
        mockExpectLater.mockReset()
        mockCreateSwapOrder.mockReset()
        mockCreateSwapOrder.mockResolvedValue({
            orderId: 'S',
            status: 'pending',
            expiresAt: null,
            steps: [],
        })
        mockReportSwapOrder.mockReset()
        mockTrackOrder.mockReset()
        mockAddIncomingToken.mockReset()
        executeSwap = vi.fn()
        registerFakeSwapAdapter({ executeSwap })
    })

    test("hands the swap account, its signer and the wired context to its swap chain's adapter", async () => {
        vi.mocked(executeSwap).mockResolvedValue({
            kind: 'success',
            orderId: 'O',
            txIds: ['T'],
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        let outcome: unknown
        await act(async () => {
            outcome = await result.current.mutateAsync(variables)
        })

        expect(outcome).toEqual({ kind: 'success', orderId: 'O', txIds: ['T'] })
        expect(executeSwap).toHaveBeenCalledWith(
            {
                ...variables,
                account: mockSwapAccount.current,
                signer: { address: 'signer-of-SWAPPER-on-algorand' },
            },
            {
                scope: { chainId: 'algorand', networkId: 'testnet' },
                deviceId: 'device-developer',
                addSignRequest: mockAddSignRequest,
                createOrder: expect.any(Function),
                reportOrder: expect.any(Function),
                registerHandoff: expect.any(Function),
                onOrderSubmitting: expect.any(Function),
                onOrderRejected: mockRemoveOrder,
            },
        )
    })

    test('adds the token the swap delivers to the receiving account, only once it went out', async () => {
        vi.mocked(executeSwap)
            .mockResolvedValueOnce({ kind: 'user-rejected' })
            .mockResolvedValueOnce({ kind: 'success', orderId: 'O', txIds: [] })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync(variables)
        })
        expect(mockAddIncomingToken).not.toHaveBeenCalled()
        await act(async () => {
            await result.current.mutateAsync(variables)
        })

        const { destinationAsset, destinationAddress } = variables.quote.request
        expect(mockAddIncomingToken).toHaveBeenCalledWith({
            accountAddress: destinationAddress,
            scope: {
                chainId: destinationAsset.chainId,
                networkId: destinationAsset.networkId,
            },
            assetId: destinationAsset.assetId,
        })
    })

    test("sends the backend calls to the account's swap scope", async () => {
        vi.mocked(executeSwap).mockImplementation(async (_params, context) => {
            await context.createOrder('q')
            await context.reportOrder({
                orderId: 'S',
                report: { status: 'cancelled' },
            })
            return { kind: 'success', orderId: 'S', txIds: [] }
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync(variables)
        })

        expect(createSwapOrder).toHaveBeenCalledWith('q', SCOPE)
        expect(reportSwapOrder).toHaveBeenCalledWith(
            'S',
            { status: 'cancelled' },
            SCOPE,
        )
    })

    describe('an order that asks for an opt-in first', () => {
        const PAYOUT = { chainId: 'algorand', networkId: 'mainnet' } as const
        const swapStep = {
            kind: 'sign-transactions' as const,
            scope: SCOPE,
            purpose: 'swap',
            transactions: ['swap'],
            presignedTransactions: null,
            feeDelegation: null,
        }
        const orderWithOptIn: SwapOrder = {
            orderId: 'O',
            status: 'pending',
            expiresAt: null,
            steps: [
                {
                    kind: 'sign-transactions',
                    scope: PAYOUT,
                    purpose: 'opt_in',
                    transactions: ['unsigned-opt-in'],
                    presignedTransactions: null,
                    feeDelegation: {
                        account: 'SENDER',
                        includeAssetOptInMbr: true,
                        optInAssetIds: ['31566704'],
                    },
                },
                swapStep,
            ],
        }

        test('opts the account in before the source chain sees the order, and reports the opt-in with the swap', async () => {
            mockCreateSwapOrder.mockResolvedValue(orderWithOptIn)
            const calls: string[] = []
            const ensureReceivable = vi.fn(
                async ({
                    onSubmitted,
                }: {
                    onSubmitted?: (txIds: string[]) => void
                }) => {
                    calls.push('opt-in')
                    onSubmitted?.(['OPTIN'])
                    return true
                },
            )
            vi.mocked(executeSwap).mockImplementation(
                async (_params, context) => {
                    const order = await context.createOrder('q')
                    calls.push(`sign ${order.steps.length} step(s)`)
                    expect(order.steps).toEqual([swapStep])
                    await context.reportOrder({
                        orderId: 'O',
                        report: {
                            status: 'sent',
                            transactions: [
                                {
                                    scope: SCOPE,
                                    txHash: 'SWAP',
                                    purpose: 'swap',
                                },
                            ],
                        },
                    })
                    return { kind: 'success', orderId: 'O', txIds: ['SWAP'] }
                },
            )
            const { result } = renderHook(() => useExecuteSwapMutation(), {
                wrapper,
            })

            await act(async () => {
                await result.current.mutateAsync({
                    ...variables,
                    ensureReceivable,
                })
            })

            expect(calls).toEqual(['opt-in', 'sign 1 step(s)'])
            expect(ensureReceivable).toHaveBeenCalledWith(
                expect.objectContaining({
                    address: 'SENDER',
                    scope: PAYOUT,
                    assetId: '31566704',
                }),
            )
            expect(reportSwapOrder).toHaveBeenCalledWith(
                'O',
                {
                    status: 'sent',
                    transactions: [
                        { scope: PAYOUT, txHash: 'OPTIN', purpose: 'opt_in' },
                        { scope: SCOPE, txHash: 'SWAP', purpose: 'swap' },
                    ],
                },
                SCOPE,
            )
        })

        test('cancels the order and hands the source chain the failure when the opt-in fails', async () => {
            mockCreateSwapOrder.mockResolvedValue(orderWithOptIn)
            mockReportSwapOrder.mockResolvedValue(undefined)
            const failure = new Error('sponsor unavailable')
            let createError: unknown
            vi.mocked(executeSwap).mockImplementation(
                async (_params, context) => {
                    try {
                        await context.createOrder('q')
                    } catch (error) {
                        createError = error
                        return {
                            kind: 'failed',
                            failure: {
                                phase: 'prepare',
                                reason: 'prepare-failed',
                                error,
                            },
                        }
                    }
                    throw new Error('the order went on past a failed opt-in')
                },
            )
            const { result } = renderHook(() => useExecuteSwapMutation(), {
                wrapper,
            })

            await act(async () => {
                await result.current.mutateAsync({
                    ...variables,
                    ensureReceivable: async () => {
                        throw failure
                    },
                })
            })

            expect(createError).toBeInstanceOf(SwapDestinationNotReadyError)
            expect(createError).toMatchObject({ reason: failure })
            expect(reportSwapOrder).toHaveBeenCalledWith(
                'O',
                { status: 'cancelled' },
                SCOPE,
            )
        })
    })

    test('refuses an account with no swap chain without executing', async () => {
        mockSwapScope.current = null
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.mutateAsync(variables),
            ).rejects.toBeInstanceOf(SwapAccountUnsupportedError)
        })

        expect(executeSwap).not.toHaveBeenCalled()
    })

    test('never retries an execution that threw', async () => {
        vi.mocked(executeSwap).mockRejectedValue(new Error('decode failed'))
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await expect(result.current.mutateAsync(variables)).rejects.toThrow(
                'decode failed',
            )
        })

        expect(executeSwap).toHaveBeenCalledTimes(1)
    })

    test('rejects without executing when no chain adapter is registered', async () => {
        swapChainAdapters.reset()
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await expect(result.current.mutateAsync(variables)).rejects.toThrow(
                'No swap adapter is registered',
            )
        })

        expect(executeSwap).not.toHaveBeenCalled()
    })

    test('refuses a shared-account swap on a chain without co-sign support', async () => {
        mockSwapAccount.current = account('JOINT', { kind: 'multisig' })
        mockSwapScope.current = SCOPE
        registerFakeSwapAdapter({
            executeSwap,
            supportsCosignedSwaps: false,
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.mutateAsync(variables),
            ).rejects.toBeInstanceOf(SwapCosignUnsupportedError)
        })

        expect(executeSwap).not.toHaveBeenCalled()
    })

    test('executes on the account, signer and scope it was called with when the swap account changes mid-swap', async () => {
        vi.mocked(executeSwap).mockResolvedValue({
            kind: 'success',
            orderId: 'O',
            txIds: ['T'],
        })
        const original = mockSwapAccount.current
        const { result, rerender } = renderHook(
            () => useExecuteSwapMutation(),
            { wrapper },
        )

        let swap: Promise<unknown> | undefined
        act(() => {
            swap = result.current.mutateAsync(variables)
        })
        mockSwapAccount.current = account('OTHER', {
            kind: 'local',
            seed: null,
        })
        mockSwapScope.current = { chainId: 'algorand', networkId: 'mainnet' }
        rerender()
        await act(async () => {
            await swap
        })

        expect(executeSwap).toHaveBeenCalledWith(
            {
                ...variables,
                account: original,
                signer: { address: 'signer-of-SWAPPER-on-algorand' },
            },
            expect.objectContaining({ scope: SCOPE }),
        )
    })

    test('tracks a cross-chain order before its broadcast, so one that dies mid-submit is still followed', async () => {
        vi.useFakeTimers({ now: 1_700_000_000_000, toFake: ['Date'] })
        const ETH = { chainId: 'ethereum', networkId: 'mainnet' } as const
        const quote = makeSwapQuote({
            routeKind: 'cross-chain',
            request: {
                sourceAsset: { ...SCOPE, assetId: '0' },
                destinationAsset: { ...ETH, assetId: 'native' },
                sourceAddress: 'ALGO_ADDR',
                destinationAddress: '0xETH',
            },
            assetIn: { ref: { ...SCOPE, assetId: '0' }, unitName: 'ALGO' },
            assetOut: { ref: { ...ETH, assetId: 'native' }, unitName: 'ETH' },
        })
        vi.mocked(executeSwap).mockImplementation(async (_params, context) => {
            context.onOrderSubmitting('O')
            return {
                kind: 'failed',
                failure: {
                    phase: 'submission',
                    reason: 'submission-failed',
                    error: new Error('unknown outcome'),
                },
            }
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync({ ...variables, quote })
        })
        vi.useRealTimers()

        expect(mockTrackOrder).toHaveBeenCalledWith({
            orderId: 'O',
            sourceScope: SCOPE,
            destinationScope: ETH,
            sourceAddress: 'ALGO_ADDR',
            destinationAddress: '0xETH',
            assetIn: { ref: { ...SCOPE, assetId: '0' }, unitName: 'ALGO' },
            assetOut: { ref: { ...ETH, assetId: 'native' }, unitName: 'ETH' },
            status: 'pending',
            createdAt: 1_700_000_000_000,
            checkedAt: 1_700_000_000_000,
        })
    })

    test('stops tracking an order a node refused', async () => {
        vi.mocked(executeSwap).mockImplementation(async (_params, context) => {
            context.onOrderRejected('O')
            return {
                kind: 'failed',
                failure: {
                    phase: 'submission',
                    reason: 'submission-failed',
                    error: new Error('rejected'),
                },
            }
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync(variables)
        })

        expect(mockRemoveOrder).toHaveBeenCalledWith('O')
    })

    test('leaves a single-chain order untracked', async () => {
        vi.mocked(executeSwap).mockImplementation(async (_params, context) => {
            context.onOrderSubmitting('O')
            return { kind: 'success', orderId: 'O', txIds: ['T'] }
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync({
                ...variables,
                quote: makeSwapQuote(),
            })
        })

        expect(mockTrackOrder).not.toHaveBeenCalled()
        expect(mockSigned).toHaveBeenCalled()
        expect(mockExpectLater).not.toHaveBeenCalled()
    })

    test.each([
        ['single-chain', 1],
        // Nothing follows its payout, so its result could never be reported.
        ['cross-chain', 0],
    ] as const)(
        'expects a co-signed %s swap to be reported later %i time(s)',
        async (routeKind, times) => {
            vi.mocked(executeSwap).mockImplementation(
                async (_params, context) => {
                    context.registerHandoff({ swapIdStr: 'O' } as never)
                    return { kind: 'pending-cosign' }
                },
            )
            const { result } = renderHook(() => useExecuteSwapMutation(), {
                wrapper,
            })

            await act(async () => {
                await result.current.mutateAsync({
                    ...variables,
                    quote: makeSwapQuote({ routeKind }),
                })
            })

            expect(mockRegisterHandoff).toHaveBeenCalledWith({ swapIdStr: 'O' })
            expect(mockExpectLater).toHaveBeenCalledTimes(times)
        },
    )

    test('tracks a single-chain deposit the provider pays out later', async () => {
        vi.mocked(executeSwap).mockImplementation(async (_params, context) => {
            context.onOrderSubmitting('O', { isPaidOutLater: true })
            return {
                kind: 'success',
                orderId: 'O',
                txIds: ['T'],
                isPaidOutLater: true,
            }
        })
        const { result } = renderHook(() => useExecuteSwapMutation(), {
            wrapper,
        })

        await act(async () => {
            await result.current.mutateAsync({
                ...variables,
                quote: makeSwapQuote(),
            })
        })

        expect(mockTrackOrder).toHaveBeenCalledWith(
            expect.objectContaining({ orderId: 'O', status: 'pending' }),
        )
        expect(mockExpectLater).toHaveBeenLastCalledWith(
            'O',
            expect.objectContaining({ routeKind: 'single-chain' }),
        )
    })
})
