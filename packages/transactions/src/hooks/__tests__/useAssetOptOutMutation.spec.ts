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
import { Decimal } from 'decimal.js'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
    useAssetOptOutMutation,
    NonZeroBalanceError,
    CreatorCannotOptOutError,
} from '../useAssetOptOutMutation'
import { sendFlowChainAdapters } from '../../chain-adapter'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'testnet' }

const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: new QueryClient() }, children)

const mockSubmit = vi.fn()
const mockAccountState = vi.fn()
const mockBuild = vi.fn()
const mockFetchOnChainAsset = vi.fn()
const mockDeleteAssetHoldings = vi.fn().mockResolvedValue(undefined)
const mockInvalidate = vi.fn()
const mockAssignFeeToGroup = vi.fn()

const { SignRequestProposedError } = vi.hoisted(() => ({
    SignRequestProposedError: class extends Error {},
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    SignRequestProposedError,
    useSignAndSubmitGroup: () => ({ submit: mockSubmit }),
    useMinimumFeeCalculator: () => ({
        assignFeeToGroup: mockAssignFeeToGroup,
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    fetchOnChainAsset: (...args: unknown[]) => mockFetchOnChainAsset(...args),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    fetchOnChainAccountState: (...args: unknown[]) => mockAccountState(...args),
    deleteAssetHoldings: (...args: unknown[]) =>
        mockDeleteAssetHoldings(...args),
    invalidateAccountQueriesForAddresses: (...args: unknown[]) =>
        mockInvalidate(...args),
}))

/** `amount` in base units. */
const holding = (assetId: string, amount: bigint) => ({
    assetId,
    amount: new Decimal(amount.toString()),
    isFrozen: false,
})

const baseAccount = {
    holdings: [holding('12345', 0n)],
}

describe('useAssetOptOutMutation', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockAccountState.mockResolvedValue(baseAccount)
        mockBuild.mockResolvedValue([[{ sender: 'SENDER' }]])
        sendFlowChainAdapters.reset()
        sendFlowChainAdapters.register({
            chainId: 'algorand',
            buildTransferTxs: vi.fn(),
            minFeeEstimate: vi.fn(),
            transactionFee: tx =>
                new Decimal(
                    String((tx as unknown as { fee?: bigint }).fee ?? 0n),
                ),
            assetHolding: {
                buildOptInTxs: vi.fn(),
                buildOptOutGroups: mockBuild,
            },
        })
        mockSubmit.mockResolvedValue({ txIds: ['tx1'] })
        // Default: the calculator passes the group through untouched, which is
        // exactly what it does for a non-quantum sender.
        mockAssignFeeToGroup.mockImplementation(
            async ({ transactions }: { transactions: unknown[] }) => ({
                transactions,
                adjustments: [],
            }),
        )
        mockFetchOnChainAsset.mockResolvedValue({
            creator: { address: 'CREATOR' },
        })
    })

    it('opts out of a single asset via the pipeline helper', async () => {
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optOut({
                sender: 'SENDER',
                assetId: '12345',
                creator: 'CREATOR',
            })
            expect(res.txIds).toEqual(['tx1'])
        })

        expect(mockBuild).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'testnet' },
            optOuts: [{ sender: 'SENDER', assetId: '12345' }],
        })
        expect(mockSubmit).toHaveBeenCalledWith({
            scope: SCOPE,
            unsignedTxs: [{ sender: 'SENDER' }],
            source: {
                name: 'asset-opt-out',
                description: 'Opt out of an asset',
            },
        })
        expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetIds: ['12345'],
            scope: { chainId: 'algorand', networkId: 'testnet' },
        })
        // Scoped, not balances-only: the holdings delete must refresh every
        // staleTime-Infinity account read.
        expect(mockInvalidate).toHaveBeenCalledTimes(1)
        expect(mockInvalidate).toHaveBeenCalledWith(expect.anything(), [
            'SENDER',
        ])
    })

    it('asks for review of the built opt-out when it exceeds the approved fee', async () => {
        const repriced = { sender: 'SENDER', fee: 1500n }
        mockBuild.mockResolvedValueOnce([[repriced]])
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })
        await act(async () => {
            await result.current.optOut({
                sender: 'SENDER',
                assetId: '12345',
                creator: 'CREATOR',
                maxFee: 1000n,
            })
        })
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({
                unsignedTxs: [repriced],
                reviewFee: true,
            }),
        )
    })

    it('hands a base58 id on in its own letter case and leaves its lower case twin', async () => {
        const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
        mockAccountState.mockResolvedValueOnce({
            holdings: [holding(mint, 0n), holding(mint.toLowerCase(), 0n)],
        })
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await result.current.optOut({ sender: 'SENDER', assetId: mint })
        })

        expect(mockFetchOnChainAsset).toHaveBeenCalledWith(mint, SCOPE)
        expect(mockBuild).toHaveBeenCalledWith(
            expect.objectContaining({
                optOuts: [{ sender: 'SENDER', assetId: mint }],
            }),
        )
        expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetIds: [mint],
            scope: SCOPE,
        })
    })

    it('looks the creator up on chain when the caller does not pass one', async () => {
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await result.current.optOut({
                sender: 'SENDER',
                assetId: '12345',
            })
        })

        expect(mockFetchOnChainAsset).toHaveBeenCalledWith('12345', {
            chainId: 'algorand',
            networkId: 'testnet',
        })
        expect(mockBuild).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'testnet' },
            optOuts: [{ sender: 'SENDER', assetId: '12345' }],
        })
    })

    it('opts out of multiple assets in a single grouped pipeline request', async () => {
        mockBuild.mockResolvedValueOnce([
            [{ sender: 'SENDER' }, { sender: 'SENDER' }],
        ])
        mockSubmit.mockResolvedValueOnce({ txIds: ['tx1', 'tx2'] })
        mockAccountState.mockResolvedValueOnce({
            holdings: [holding('12345', 0n), holding('67890', 0n)],
        })

        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optOut([
                { sender: 'SENDER', assetId: '12345', creator: 'C1' },
                { sender: 'SENDER', assetId: '67890', creator: 'C2' },
            ])
            expect(res.txIds).toEqual(['tx1', 'tx2'])
        })

        expect(mockBuild).toHaveBeenCalledTimes(1)
        expect(mockSubmit).toHaveBeenCalledWith({
            scope: SCOPE,
            unsignedTxs: [{ sender: 'SENDER' }, { sender: 'SENDER' }],
            source: {
                name: 'asset-opt-out',
                description: 'Opt out of an asset',
            },
        })
        expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetIds: ['12345', '67890'],
            scope: { chainId: 'algorand', networkId: 'testnet' },
        })
        expect(mockInvalidate).toHaveBeenCalledTimes(1)
    })

    // algod rejects an underfunded Falcon group outright
    // (`txgroup with 1mA fees is less than 3mA`), so the built group must go
    // through the fee calculator before it is signed.
    it('submits the fee-raised group returned by the minimum-fee calculator', async () => {
        const built = { sender: 'SENDER', fee: 1000n }
        const raised = { sender: 'SENDER', fee: 3000n }
        mockBuild.mockResolvedValueOnce([[built]])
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

        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await result.current.optOut({
                sender: 'SENDER',
                assetId: '12345',
                creator: 'CREATOR',
            })
        })

        expect(mockAssignFeeToGroup).toHaveBeenCalledWith({
            transactions: [built],
        })
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ unsignedTxs: [raised] }),
        )
    })

    describe('when the opt-outs span several groups', () => {
        const heldBy = (...ids: string[]) => ({
            holdings: ids.map(id => holding(id, 0n)),
        })

        it('signs and submits each group in turn and reconciles once after all of them', async () => {
            const a = { sender: 'SENDER', id: 'a' }
            const b = { sender: 'SENDER', id: 'b' }
            const c = { sender: 'SENDER', id: 'c' }
            mockBuild.mockResolvedValueOnce([[a, b], [c]])
            mockAccountState.mockResolvedValueOnce(heldBy('1', '2', '3'))
            mockSubmit
                .mockResolvedValueOnce({ txIds: ['tx1', 'tx2'] })
                .mockResolvedValueOnce({ txIds: ['tx3'] })
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            let txIds: string[] = []
            await act(async () => {
                txIds = (
                    await result.current.optOut([
                        { sender: 'SENDER', assetId: '1', creator: 'C' },
                        { sender: 'SENDER', assetId: '2', creator: 'C' },
                        { sender: 'SENDER', assetId: '3', creator: 'C' },
                    ])
                ).txIds
            })

            expect(mockBuild).toHaveBeenCalledTimes(1)
            expect(mockAssignFeeToGroup).toHaveBeenNthCalledWith(1, {
                transactions: [a, b],
            })
            expect(mockAssignFeeToGroup).toHaveBeenNthCalledWith(2, {
                transactions: [c],
            })
            expect(mockSubmit).toHaveBeenCalledTimes(2)
            expect(mockSubmit.mock.calls[0][0].unsignedTxs).toEqual([a, b])
            expect(mockSubmit.mock.calls[1][0].unsignedTxs).toEqual([c])
            expect(txIds).toEqual(['tx1', 'tx2', 'tx3'])
            expect(mockDeleteAssetHoldings).toHaveBeenCalledTimes(1)
            expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
                accountAddress: 'SENDER',
                assetIds: ['1', '2', '3'],
                scope: SCOPE,
            })
            expect(mockInvalidate).toHaveBeenCalledTimes(1)
        })

        it('asks for fee review only on the group whose transaction is over its approved fee', async () => {
            const a = { sender: 'SENDER', fee: 1000n }
            const b = { sender: 'SENDER', fee: 1500n }
            mockBuild.mockResolvedValueOnce([[a], [b]])
            mockAccountState.mockResolvedValueOnce(heldBy('1', '2'))
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await result.current.optOut([
                    {
                        sender: 'SENDER',
                        assetId: '1',
                        creator: 'C',
                        maxFee: 1000n,
                    },
                    {
                        sender: 'SENDER',
                        assetId: '2',
                        creator: 'C',
                        maxFee: 1000n,
                    },
                ])
            })

            expect(mockSubmit.mock.calls[0][0].reviewFee).toBeFalsy()
            expect(mockSubmit.mock.calls[1][0].reviewFee).toBe(true)
        })

        it('proposes every group of a shared account before handing off, and keeps the holdings', async () => {
            mockBuild.mockResolvedValueOnce([
                [{ sender: 'SENDER' }],
                [{ sender: 'SENDER' }],
            ])
            mockAccountState.mockResolvedValueOnce(heldBy('1', '2'))
            mockSubmit.mockRejectedValue(new SignRequestProposedError())
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await expect(
                    result.current.optOut([
                        { sender: 'SENDER', assetId: '1', creator: 'C' },
                        { sender: 'SENDER', assetId: '2', creator: 'C' },
                    ]),
                ).rejects.toBeInstanceOf(SignRequestProposedError)
            })

            expect(mockSubmit).toHaveBeenCalledTimes(2)
            expect(mockDeleteAssetHoldings).not.toHaveBeenCalled()
        })

        it('stops at the group that fails and settles the assets already removed, on chain before or by an earlier group', async () => {
            mockBuild.mockResolvedValueOnce([
                [{ sender: 'SENDER' }],
                [{ sender: 'SENDER' }],
                [{ sender: 'SENDER' }],
            ])
            mockAccountState.mockResolvedValueOnce(heldBy('1', '2', '3'))
            const declined = new Error('declined')
            mockSubmit
                .mockResolvedValueOnce({ txIds: ['tx1'] })
                .mockRejectedValueOnce(declined)
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await expect(
                    result.current.optOut([
                        { sender: 'SENDER', assetId: '1', creator: 'C' },
                        { sender: 'SENDER', assetId: '2', creator: 'C' },
                        { sender: 'SENDER', assetId: '3', creator: 'C' },
                        { sender: 'SENDER', assetId: '4', creator: 'C' },
                    ]),
                ).rejects.toMatchObject({
                    name: 'PartialAssetOptOutError',
                    removedAssetIds: ['1', '4'],
                    cause: declined,
                })
            })

            expect(mockSubmit).toHaveBeenCalledTimes(2)
            expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
                accountAddress: 'SENDER',
                assetIds: ['1', '4'],
                scope: SCOPE,
            })
            expect(mockInvalidate).toHaveBeenCalledWith(expect.anything(), [
                'SENDER',
            ])
        })
    })

    describe('when the opt-outs come from several accounts', () => {
        const optOuts = [
            { sender: 'A', assetId: '1', creator: 'C' },
            { sender: 'B', assetId: '1', creator: 'C' },
        ]
        const heldPer = (amounts: Record<string, bigint | undefined>) =>
            mockAccountState.mockImplementation(async (sender: string) => {
                const amount = amounts[sender]
                return {
                    holdings:
                        amount === undefined ? [] : [holding('1', amount)],
                }
            })

        it('refuses when an account other than the first still holds units', async () => {
            heldPer({ A: 0n, B: 5n })
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await expect(
                    result.current.optOut(optOuts),
                ).rejects.toBeInstanceOf(NonZeroBalanceError)
            })

            expect(mockSubmit).not.toHaveBeenCalled()
        })

        it('submits and reconciles each account by its own holdings', async () => {
            heldPer({ B: 0n })
            const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
                wrapper,
            })

            await act(async () => {
                await result.current.optOut(optOuts)
            })

            expect(mockBuild).toHaveBeenCalledWith({
                scope: SCOPE,
                optOuts: [{ sender: 'B', assetId: '1' }],
            })
            for (const accountAddress of ['A', 'B']) {
                expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
                    accountAddress,
                    assetIds: ['1'],
                    scope: SCOPE,
                })
            }
            expect(mockInvalidate).toHaveBeenCalledWith(expect.anything(), [
                'A',
                'B',
            ])
        })
    })

    it('throws NonZeroBalanceError without calling the pipeline', async () => {
        mockAccountState.mockResolvedValueOnce({
            holdings: [holding('12345', 5n)],
        })

        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optOut({
                    sender: 'SENDER',
                    assetId: '12345',
                    creator: 'CREATOR',
                }),
            ).rejects.toBeInstanceOf(NonZeroBalanceError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
    })

    it('throws CreatorCannotOptOutError when sender == creator', async () => {
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optOut({
                    sender: 'CREATOR',
                    assetId: '12345',
                    creator: 'CREATOR',
                }),
            ).rejects.toBeInstanceOf(CreatorCannotOptOutError)
        })

        expect(mockSubmit).not.toHaveBeenCalled()
    })

    it('skips submit but still reconciles local state when the asset is already gone on-chain', async () => {
        mockAccountState.mockResolvedValueOnce({
            holdings: [],
        })

        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optOut({
                sender: 'SENDER',
                assetId: '12345',
                creator: 'CREATOR',
            })
            expect(res.txIds).toEqual([])
        })

        expect(mockBuild).not.toHaveBeenCalled()
        expect(mockSubmit).not.toHaveBeenCalled()
        expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetIds: ['12345'],
            scope: { chainId: 'algorand', networkId: 'testnet' },
        })
        expect(mockInvalidate).toHaveBeenCalledTimes(1)
    })

    it('only submits assets still held when some are already gone on-chain', async () => {
        mockAccountState.mockResolvedValueOnce({
            holdings: [holding('12345', 0n)],
        })
        mockBuild.mockResolvedValueOnce([[{ sender: 'SENDER' }]])
        mockSubmit.mockResolvedValueOnce({ txIds: ['tx1'] })

        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optOut([
                { sender: 'SENDER', assetId: '12345', creator: 'C1' },
                { sender: 'SENDER', assetId: '67890', creator: 'C2' },
            ])
            expect(res.txIds).toEqual(['tx1'])
        })

        expect(mockBuild).toHaveBeenCalledWith(
            expect.objectContaining({
                optOuts: [{ sender: 'SENDER', assetId: '12345' }],
            }),
        )
        expect(mockDeleteAssetHoldings).toHaveBeenCalledWith({
            accountAddress: 'SENDER',
            assetIds: ['12345', '67890'],
            scope: { chainId: 'algorand', networkId: 'testnet' },
        })
    })

    it('does not call deleteAssetHoldings when submit fails', async () => {
        mockSubmit.mockRejectedValueOnce(new Error('user cancelled'))
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            await expect(
                result.current.optOut({
                    sender: 'SENDER',
                    assetId: '12345',
                    creator: 'CREATOR',
                }),
            ).rejects.toThrow('user cancelled')
        })

        expect(mockDeleteAssetHoldings).not.toHaveBeenCalled()
        expect(mockInvalidate).not.toHaveBeenCalled()
        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error?.message).toBe('user cancelled')
    })

    it('resolves an empty selection without touching the chain or the local DB', async () => {
        const { result } = renderHook(() => useAssetOptOutMutation(SCOPE), {
            wrapper,
        })

        await act(async () => {
            const res = await result.current.optOut([])
            expect(res.txIds).toEqual([])
        })

        expect(mockAccountState).not.toHaveBeenCalled()
        expect(mockSubmit).not.toHaveBeenCalled()
        expect(mockDeleteAssetHoldings).not.toHaveBeenCalled()
        expect(mockInvalidate).not.toHaveBeenCalled()
        expect(result.current.isLoading).toBe(false)
    })
})
