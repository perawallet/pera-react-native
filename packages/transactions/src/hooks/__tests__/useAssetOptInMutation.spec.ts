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
import { createElement, type ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { endDatabaseSessions } from '@perawallet/wallet-core-database'
import { NoConnectionError } from '@perawallet/wallet-core-shared'
import {
    useAssetOptInMutation,
    AlreadyOptedInError,
    InsufficientBalanceForOptInError,
} from '../useAssetOptInMutation'
import { sendFlowChainAdapters } from '../../chain-adapter'
import { transferChainAdapters } from '../../transfer-adapter'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'testnet' }

const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: new QueryClient() }, children)

const mockSubmit = vi.fn()
const mockAccountState = vi.fn()
const mockBuild = vi.fn()
const mockInsertAssetHolding = vi.fn().mockResolvedValue(undefined)
const mockFetchAndPersistAssets = vi.fn().mockResolvedValue(undefined)
const mockInvalidate = vi.fn()
const mockUseFeeConfig = vi.fn()
const mockHoldingReserve = vi.fn()
const mockAssignFeeToGroup = vi.fn()

vi.mock('@perawallet/wallet-core-signing', () => ({
    useFeeConfig: () => mockUseFeeConfig(),
    useSignAndSubmitGroup: () => ({ submit: mockSubmit }),
    useMinimumFeeCalculator: () => ({
        assignFeeToGroup: mockAssignFeeToGroup,
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    fetchOnChainAccountState: (...args: unknown[]) => mockAccountState(...args),
    insertAssetHolding: (...args: unknown[]) => mockInsertAssetHolding(...args),
    invalidateAccountQueriesForAddresses: (...args: unknown[]) =>
        mockInvalidate(...args),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    fetchAndPersistAssets: (...args: unknown[]) =>
        mockFetchAndPersistAssets(...args),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({}))

/** Base-unit (microAlgo) inputs, shaped as the on-chain read returns them. */
const accountState = (
    balance: bigint,
    minBalance: bigint,
    heldAssetIds: string[] = [],
) => ({
    nativeBalanceBaseUnits: new Decimal(balance.toString()),
    reserveBalance: new Decimal(minBalance.toString()),
    holdings: heldAssetIds.map(assetId => ({
        assetId,
        amount: new Decimal(0),
        isFrozen: false,
    })),
})

describe('useAssetOptInMutation', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockAccountState.mockResolvedValue(accountState(1000000n, 100000n))
        mockBuild.mockResolvedValue([{ sender: 'SENDER', fee: 1000n }])
        sendFlowChainAdapters.reset()
        sendFlowChainAdapters.register({
            chainId: 'algorand',
            buildTransferTxs: vi.fn(),
            minFeeEstimate: vi.fn(),
            transactionFee: tx =>
                new Decimal(String((tx as unknown as { fee: bigint }).fee)),
            assetHolding: {
                buildOptInTxs: mockBuild,
                buildOptOutGroups: vi.fn(),
            },
        })
        transferChainAdapters.reset()
        transferChainAdapters.register({
            isZeroAddress: () => false,
            chainId: 'algorand',
            build: vi.fn(),
            getFeeEstimate: vi.fn(),
            spendableBalance: vi.fn(),
            holdingReserve: () => mockHoldingReserve(),
        })
        mockHoldingReserve.mockReturnValue(new Decimal(100000))
        // Default: pass-through, which is what the calculator does for a
        // non-quantum sender.
        mockAssignFeeToGroup.mockImplementation(
            async ({ transactions }: { transactions: unknown[] }) => ({
                transactions,
                adjustments: [],
            }),
        )
        mockSubmit.mockResolvedValue({ txIds: ['tx1'] })
        mockUseFeeConfig.mockReturnValue({
            minTxnFee: 1000n,
            pqMultiplier: 3n,
        })
    })

    it('builds an opt-in through the chain adapter and submits via the pipeline helper', async () => {
        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optIn({
                sender: 'SENDER',
                assetId: '12345',
            })
            expect(res.txIds).toEqual(['tx1'])
        })

        expect(mockBuild).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'testnet' },
            sender: 'SENDER',
            assetId: '12345',
        })
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                unsignedTxs: [{ sender: 'SENDER', fee: 1000n }],
            }),
        )
        expect(mockInsertAssetHolding).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetId: '12345',
            scope: { chainId: 'algorand', networkId: 'testnet' },
        })
        expect(mockFetchAndPersistAssets).toHaveBeenCalledWith(['12345'], {
            chainId: 'algorand',
            networkId: 'testnet',
        })
        // The scoped invalidation is what refreshes every staleTime-Infinity
        // account read (balances, holdings page, NFT gallery sort caches).
        expect(mockInvalidate).toHaveBeenCalledTimes(1)
        expect(mockInvalidate).toHaveBeenCalledWith(expect.anything(), [
            'SENDER',
        ])
    })

    it('hands a base58 id on in its own letter case, past its lower case twin', async () => {
        const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
        mockAccountState.mockResolvedValueOnce(
            accountState(1000000n, 100000n, [mint.toLowerCase()]),
        )
        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await result.current.optIn({ sender: 'SENDER', assetId: mint })
        })

        expect(mockBuild).toHaveBeenCalledWith(
            expect.objectContaining({ assetId: mint }),
        )
        expect(mockInsertAssetHolding).toHaveBeenCalledWith(
            expect.objectContaining({ assetId: mint }),
        )
        expect(mockFetchAndPersistAssets).toHaveBeenCalledWith([mint], SCOPE)
    })

    it('throws AlreadyOptedInError without calling the pipeline', async () => {
        mockAccountState.mockResolvedValueOnce(
            accountState(1000000n, 100000n, ['12345']),
        )

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toBeInstanceOf(AlreadyOptedInError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error).toBeInstanceOf(AlreadyOptedInError)
        expect(result.current.isLoading).toBe(false)
    })

    it('throws InsufficientBalanceForOptInError without calling the pipeline', async () => {
        mockAccountState.mockResolvedValueOnce(accountState(1n, 100000n))

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toBeInstanceOf(InsufficientBalanceForOptInError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
    })

    it('reports the ALGO shortfall so the toast can say how much is missing', async () => {
        // 100000 minBalance + 100000 holding reserve + 1000 fee = 201000 needed;
        // 100000 held leaves 101000 microAlgos short.
        mockAccountState.mockResolvedValueOnce(accountState(100000n, 100000n))

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toMatchObject({
                metadata: { params: { shortfall: '0.101' } },
            })
        })
    })

    it('balance check follows the remote-config asset MBR', async () => {
        // Non-default asset MBR (200000). Balance 250000 clears the old
        // threshold (100000 + 100000 + 1000 = 201000) but not the new one
        // (100000 + 200000 + 1000 = 301000), so the opt-in must be rejected.
        mockHoldingReserve.mockReturnValue(new Decimal(200000))
        mockAccountState.mockResolvedValueOnce(accountState(250000n, 100000n))

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toBeInstanceOf(InsufficientBalanceForOptInError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
    })

    // a Falcon-signed opt-in must carry the PQ minimum, or algod
    // rejects it with `txgroup with 1mA fees is less than 3mA`.
    it('asks for review when the minimum-fee calculator raises the approved opt-in fee', async () => {
        const built = { sender: 'SENDER', fee: 1000n }
        const raised = { sender: 'SENDER', fee: 3000n }
        mockBuild.mockResolvedValueOnce([built])
        mockAssignFeeToGroup.mockResolvedValueOnce({
            transactions: [raised],
            adjustments: [
                {
                    index: 0,
                    originalFee: 1000n,
                    adjustedFee: 3000n,
                    reason: 'quantum-minimum',
                },
            ],
        })

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await result.current.optIn({
                sender: 'SENDER',
                assetId: '12345',
                maxFee: 1000n,
            })
        })

        expect(mockAssignFeeToGroup).toHaveBeenCalledWith({
            transactions: [built],
        })
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ unsignedTxs: [raised], reviewFee: true }),
        )
    })

    it('balance check uses the raised PQ fee, not the base minimum', async () => {
        // 100000 minBalance + 100000 holding reserve leaves 2000 spare. That clears a
        // 1000 base fee but not the 3000 a quantum signer actually pays, so the
        // opt-in must be rejected before anything is signed.
        mockAssignFeeToGroup.mockResolvedValueOnce({
            transactions: [{ sender: 'SENDER', fee: 3000n }],
            adjustments: [
                {
                    index: 0,
                    originalFee: 1000n,
                    adjustedFee: 3000n,
                    reason: 'quantum-minimum',
                },
            ],
        })
        mockAccountState.mockResolvedValueOnce(accountState(202000n, 100000n))

        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toBeInstanceOf(InsufficientBalanceForOptInError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
    })

    it('reports the sent opt-in but saves nothing when the database was cleared during submit', async () => {
        mockSubmit.mockImplementationOnce(async () => {
            await endDatabaseSessions()
            return { txIds: ['tx1'] }
        })
        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).resolves.toEqual({ txIds: ['tx1'] })
        })

        expect(mockInsertAssetHolding).not.toHaveBeenCalled()
        expect(mockFetchAndPersistAssets).not.toHaveBeenCalled()
    })

    it('does not run post-submit work when submit fails', async () => {
        mockSubmit.mockRejectedValueOnce(new Error('user cancelled'))
        const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
            wrapper,
        })
        await act(async () => {
            await expect(
                result.current.optIn({ sender: 'SENDER', assetId: '12345' }),
            ).rejects.toThrow('user cancelled')
        })
        expect(mockInsertAssetHolding).not.toHaveBeenCalled()
        expect(mockFetchAndPersistAssets).not.toHaveBeenCalled()
        expect(mockInvalidate).not.toHaveBeenCalled()
    })

    describe('offline', () => {
        afterEach(() => onlineManager.setOnline(true))

        it('throws NoConnectionError before any algod call when offline', async () => {
            onlineManager.setOnline(false)
            const { result } = renderHook(() => useAssetOptInMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await expect(
                    result.current.optIn({
                        sender: 'SENDER',
                        assetId: '123',
                    }),
                ).rejects.toBeInstanceOf(NoConnectionError)
            })

            expect(mockAccountState).not.toHaveBeenCalled()
            expect(mockBuild).not.toHaveBeenCalled()
        })
    })
})
