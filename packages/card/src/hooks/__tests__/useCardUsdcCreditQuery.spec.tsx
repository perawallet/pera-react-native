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
import { renderHook } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    useCardUsdcCreditQuery,
    UsdcCreditTimeoutError,
} from '../useCardUsdcCreditQuery'
import { registerFakeCardAdapter } from '../../__tests__/fakeCardAdapter'

const SCOPES: ChainScope[] = [
    { chainId: 'algorand', networkId: 'testnet' } as const,
    { chainId: 'ethereum', networkId: 'sepolia' },
]

const mocks = {
    getAssetBalance: vi.fn(),
    settlementAsset: vi.fn(),
}

const renderCredit = (scope: ChainScope) => {
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    return renderHook(() => useCardUsdcCreditQuery(scope), { wrapper })
}

describe.each(SCOPES)('useCardUsdcCreditQuery ($chainId)', SCOPE => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.settlementAsset.mockReturnValue('10458941')
        registerFakeCardAdapter({
            chainId: SCOPE.chainId,
            getAssetBalance: mocks.getAssetBalance,
            settlementAsset: mocks.settlementAsset,
        })
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
        onlineManager.setOnline(true)
    })

    it('reads the USDC holding fresh each time', async () => {
        mocks.getAssetBalance.mockResolvedValueOnce(2_500_000n)
        mocks.getAssetBalance.mockResolvedValueOnce(0n)
        const { result } = renderCredit(SCOPE)

        await expect(result.current.readUsdcBalance('ADDR')).resolves.toBe(
            2_500_000n,
        )
        await expect(result.current.readUsdcBalance('ADDR')).resolves.toBe(0n)
        expect(mocks.getAssetBalance).toHaveBeenCalledWith(
            SCOPE,
            'ADDR',
            '10458941',
        )
        expect(mocks.settlementAsset).toHaveBeenCalledWith(SCOPE)
    })

    it('reads zero without asking the chain on a network with no known USDC', async () => {
        mocks.settlementAsset.mockReturnValue(null)
        const { result } = renderCredit(SCOPE)

        await expect(result.current.readUsdcBalance('ADDR')).resolves.toBe(0n)
        expect(mocks.getAssetBalance).not.toHaveBeenCalled()
    })

    it('resolves with the credited delta once the minimum has landed', async () => {
        mocks.getAssetBalance
            .mockResolvedValueOnce(1_000_000n)
            .mockResolvedValueOnce(1_000_000n)
            .mockResolvedValueOnce(61_000_000n)
        const { result } = renderCredit(SCOPE)

        const pending = result.current.waitForUsdcCredit({
            address: 'ADDR',
            before: 1_000_000n,
            minimum: 59_000_000n,
        })
        await vi.advanceTimersByTimeAsync(3100)

        await expect(pending).resolves.toBe(60_000_000n)
        expect(mocks.getAssetBalance).toHaveBeenCalledTimes(3)
    })

    it('keeps polling while the credit is below the minimum', async () => {
        mocks.getAssetBalance
            .mockResolvedValueOnce(1_500_000n)
            .mockResolvedValueOnce(3_000_000n)
        const { result } = renderCredit(SCOPE)

        const pending = result.current.waitForUsdcCredit({
            address: 'ADDR',
            before: 1_000_000n,
            minimum: 2_000_000n,
        })
        await vi.advanceTimersByTimeAsync(1600)

        await expect(pending).resolves.toBe(2_000_000n)
    })

    it('stops polling once the credit lands', async () => {
        mocks.getAssetBalance.mockResolvedValue(5_000_000n)
        const { result } = renderCredit(SCOPE)

        await expect(
            (async () => {
                const pending = result.current.waitForUsdcCredit({
                    address: 'ADDR',
                    before: 1_000_000n,
                    minimum: 1n,
                })
                await vi.advanceTimersByTimeAsync(10)
                return pending
            })(),
        ).resolves.toBe(4_000_000n)
        await vi.advanceTimersByTimeAsync(10_000)

        expect(mocks.getAssetBalance).toHaveBeenCalledTimes(1)
    })

    it('gives up once the deadline passes', async () => {
        mocks.getAssetBalance.mockResolvedValue(1_000_000n)
        const { result } = renderCredit(SCOPE)

        const pending = result.current.waitForUsdcCredit({
            address: 'ADDR',
            before: 1_000_000n,
            minimum: 1n,
        })
        // Attach the handler first so the rejection is never unhandled.
        const outcome = pending.then(
            () => 'resolved',
            (error: unknown) => error,
        )
        await vi.advanceTimersByTimeAsync(46_000)

        await expect(outcome).resolves.toBeInstanceOf(UsdcCreditTimeoutError)
    })

    it('keeps waiting past a failed read', async () => {
        mocks.getAssetBalance
            .mockRejectedValueOnce(new Error('algod down'))
            .mockResolvedValueOnce(5_000_000n)
        const { result } = renderCredit(SCOPE)

        const pending = result.current.waitForUsdcCredit({
            address: 'ADDR',
            before: 1_000_000n,
            minimum: 1n,
        })
        await vi.advanceTimersByTimeAsync(1600)

        await expect(pending).resolves.toBe(4_000_000n)
    })

    it('surfaces what kept the reads failing once the deadline passes', async () => {
        mocks.getAssetBalance.mockRejectedValue(new Error('algod down'))
        const { result } = renderCredit(SCOPE)

        const outcome = result.current
            .waitForUsdcCredit({
                address: 'ADDR',
                before: 0n,
                minimum: 1n,
            })
            .then(
                () => 'resolved',
                (error: unknown) => error,
            )
        await vi.advanceTimersByTimeAsync(46_000)

        await expect(outcome).resolves.toMatchObject({ message: 'algod down' })
    })

    it('fails an offline balance read instead of holding it until reconnect', async () => {
        onlineManager.setOnline(false)
        mocks.getAssetBalance.mockRejectedValue(new Error('offline'))
        const { result } = renderCredit(SCOPE)
        const onSettled = vi.fn()

        result.current
            .readUsdcBalance('ADDR')
            .then(onSettled, (error: Error) => onSettled(error.message))
        await vi.advanceTimersByTimeAsync(10)

        expect(onSettled).toHaveBeenCalledWith('offline')
    })

    it('ends an offline wait at the deadline', async () => {
        onlineManager.setOnline(false)
        mocks.getAssetBalance.mockRejectedValue(new Error('offline'))
        const { result } = renderCredit(SCOPE)
        const onSettled = vi.fn()

        result.current
            .waitForUsdcCredit({ address: 'ADDR', before: 0n, minimum: 1n })
            .then(onSettled, (error: Error) => onSettled(error.message))
        await vi.advanceTimersByTimeAsync(46_000)

        expect(onSettled).toHaveBeenCalledWith('offline')
    })
})
