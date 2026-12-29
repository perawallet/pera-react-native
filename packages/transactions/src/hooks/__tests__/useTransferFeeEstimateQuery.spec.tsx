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
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import {
    i18nKey,
    type FeeEstimate,
    type TransferIntent,
} from '@perawallet/wallet-core-chain-contract'
import {
    transferChainAdapters,
    type TransferChainAdapter,
} from '../../transfer-adapter'
import {
    useTransferFeeEstimateQuery,
    type TransferFeeEstimateInput,
} from '../useTransferFeeEstimateQuery'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const INTENT: TransferIntent = {
    kind: 'transfer',
    from: 'SENDER',
    to: 'RECEIVER',
    assetRef: { chainId: SCOPE.chainId, assetId: '0' },
    amount: new Decimal(1_000),
}
const ESTIMATE: FeeEstimate = {
    assetRef: { chainId: SCOPE.chainId, assetId: '0' },
    presets: [
        {
            id: 'only',
            label: { key: i18nKey('fixture.fee') },
            amount: new Decimal(21_000),
        },
    ],
    defaultPresetId: 'only',
}

const getFeeEstimate = vi.fn<TransferChainAdapter['getFeeEstimate']>()

const wrapper =
    (queryClient: QueryClient) =>
    ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    )

describe('useTransferFeeEstimateQuery', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        vi.clearAllMocks()
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
        transferChainAdapters.reset()
        transferChainAdapters.register({
            isZeroAddress: () => false,
            chainId: SCOPE.chainId,
            build: vi.fn(),
            getFeeEstimate,
            spendableBalance: vi.fn(),
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    const render = (
        input: TransferFeeEstimateInput | undefined,
        options?: { isLive?: boolean },
    ) =>
        renderHook(() => useTransferFeeEstimateQuery(input, options), {
            wrapper: wrapper(queryClient),
        })

    it('prices the intent through the chain transfer adapter', async () => {
        getFeeEstimate.mockResolvedValue(ESTIMATE)

        const { result } = render({ intent: INTENT, scope: SCOPE })

        await waitFor(() => expect(result.current.data).toEqual(ESTIMATE))
        expect(getFeeEstimate).toHaveBeenCalledWith(INTENT, { scope: SCOPE })
        expect(result.current.isPending).toBe(false)
    })

    it('re-reads a live estimate every 15 seconds while mounted', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        getFeeEstimate.mockResolvedValue(ESTIMATE)
        render({ intent: INTENT, scope: SCOPE }, { isLive: true })
        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(1))

        await act(() => vi.advanceTimersByTimeAsync(15_000))

        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(2))
    })

    it('leaves an estimate that is not live as read', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        getFeeEstimate.mockResolvedValue(ESTIMATE)
        render({ intent: INTENT, scope: SCOPE })
        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(1))

        await act(() => vi.advanceTimersByTimeAsync(60_000))

        expect(getFeeEstimate).toHaveBeenCalledTimes(1)
    })

    it('keeps a held estimate error-free when a later poll fails', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        getFeeEstimate.mockResolvedValueOnce(ESTIMATE)
        getFeeEstimate.mockRejectedValue(new Error('rpc down'))
        const { result } = render(
            { intent: INTENT, scope: SCOPE },
            { isLive: true },
        )
        await waitFor(() => expect(result.current.data).toEqual(ESTIMATE))

        await act(() => vi.advanceTimersByTimeAsync(15_000))
        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(2))

        expect(result.current.data).toEqual(ESTIMATE)
        expect(result.current.isError).toBe(false)
    })

    it('re-reads on refresh', async () => {
        getFeeEstimate.mockResolvedValue(ESTIMATE)
        const { result } = render({ intent: INTENT, scope: SCOPE })
        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(1))

        act(() => result.current.refresh())

        await waitFor(() => expect(getFeeEstimate).toHaveBeenCalledTimes(2))
    })

    it('stays idle and not pending without an input', () => {
        const { result } = render(undefined)

        expect(getFeeEstimate).not.toHaveBeenCalled()
        expect(result.current.data).toBeUndefined()
        expect(result.current.isPending).toBe(false)
    })

    it('re-prices on refresh after a failed estimate', async () => {
        getFeeEstimate.mockRejectedValueOnce(new Error('rpc down'))
        const { result } = render({ intent: INTENT, scope: SCOPE })
        await waitFor(() => expect(result.current.isError).toBe(true))
        getFeeEstimate.mockResolvedValue(ESTIMATE)

        act(() => result.current.refresh())

        await waitFor(() => expect(result.current.data).toEqual(ESTIMATE))
        expect(getFeeEstimate).toHaveBeenCalledTimes(2)
    })

    it('reports a failed estimate', async () => {
        getFeeEstimate.mockRejectedValue(new Error('rpc down'))

        const { result } = render({ intent: INTENT, scope: SCOPE })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.data).toBeUndefined()
    })

    it('carries the error behind a failed estimate, and none once it recovers', async () => {
        const failure = new Error('insufficient funds')
        getFeeEstimate.mockRejectedValueOnce(failure)
        const { result } = render({ intent: INTENT, scope: SCOPE })
        await waitFor(() => expect(result.current.error).toBe(failure))
        getFeeEstimate.mockResolvedValue(ESTIMATE)

        act(() => result.current.refresh())

        await waitFor(() => expect(result.current.error).toBeNull())
    })

    it('keeps a failed estimate an error while it is read again', async () => {
        const failure = new Error('rpc down')
        getFeeEstimate.mockRejectedValueOnce(failure)
        const { result } = render({ intent: INTENT, scope: SCOPE })
        await waitFor(() => expect(result.current.isError).toBe(true))
        getFeeEstimate.mockReturnValue(new Promise(() => {}))

        act(() => result.current.refresh())

        await waitFor(() => expect(result.current.isRetrying).toBe(true))
        expect(result.current.isError).toBe(true)
        expect(result.current.error).toBe(failure)
    })

    it('carries no failure over to a new input', async () => {
        getFeeEstimate.mockRejectedValueOnce(new Error('rpc down'))
        const { result, rerender } = renderHook(
            ({ input }: { input: TransferFeeEstimateInput }) =>
                useTransferFeeEstimateQuery(input),
            {
                wrapper: wrapper(queryClient),
                initialProps: { input: { intent: INTENT, scope: SCOPE } },
            },
        )
        await waitFor(() => expect(result.current.isError).toBe(true))
        getFeeEstimate.mockReturnValue(new Promise(() => {}))

        rerender({
            input: {
                intent: { ...INTENT, amount: INTENT.amount.plus(1) },
                scope: SCOPE,
            },
        })

        await waitFor(() => expect(result.current.isError).toBe(false))
        expect(result.current.isRetrying).toBe(false)
    })
})
