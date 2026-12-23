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

import { takeEntryPoint } from '@perawallet/wallet-core-device'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { Decimal } from 'decimal.js'

const {
    mockTakeTabResumeIntent,
    mockTakeTabResumeResult,
    mockSetSelectedAccountId,
    mockOpenSendFunds,
    mockSuccessToast,
    surfaceState,
    swapOptionsState,
    payoutState,
} = vi.hoisted(() => ({
    swapOptionsState: {
        current: [] as { chainId: string; isEnabled: boolean }[],
    },
    payoutState: { address: '0xETH_ADDR' as string | undefined },
    mockTakeTabResumeIntent: vi.fn(),
    mockTakeTabResumeResult: vi.fn(),
    mockSetSelectedAccountId: vi.fn(),
    mockOpenSendFunds: vi.fn(),
    mockSuccessToast: vi.fn(),
    surfaceState: { current: 'popup' as string },
}))

vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    takeTabResumeIntent: () => mockTakeTabResumeIntent(),
    takeTabResumeResult: () => mockTakeTabResumeResult(),
}))

vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    getSurface: () => surfaceState.current,
}))

vi.mock('@hooks/useCapability', async () =>
    (await import('@test-utils/capability-mock')).capabilityHookMock(),
)

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ successToast: mockSuccessToast }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => {
    type TestAccount = {
        id: string
        chains: Record<string, { address: string }>
    }
    return {
        useAllAccounts: (): TestAccount[] => [
            {
                id: 'ledger-id',
                chains: { algorand: { address: 'LEDGER_ADDR' } },
            },
            {
                id: 'eth-id',
                chains: {
                    ethereum: { address: '0xETH_ADDR' },
                    base: { address: '0xETH_ADDR' },
                },
            },
        ],
        findAccountByAddressOn: (
            accounts: TestAccount[],
            chainId: string,
            address: string,
        ) => accounts.find(a => a.chains[chainId]?.address === address),
        useSelectedAccountId: () => ({
            setSelectedAccountId: mockSetSelectedAccountId,
        }),
        useAccountChainOptionsResolver: () => () => swapOptionsState.current,
        isSameAddress: (_chainId: string, a: string, b: string) => a === b,
    }
})

vi.mock('@modules/deeplink', () => ({
    useSendFundsDeeplink: () => mockOpenSendFunds,
}))

import { swapPayoutAddressOn } from '@perawallet/wallet-core-swaps'
import { capabilityState } from '@test-utils/capability-mock'
import {
    TAB_RESUME_MAX_AGE_MS,
    TAB_RESUME_RESULT_MAX_AGE_MS,
    useTabResume,
    useTabResumeResultToast,
} from '../useTabResume.web'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('useTabResume (web)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        capabilityState.reset()
        swapOptionsState.current = [{ chainId: 'algorand', isEnabled: true }]
        payoutState.address = '0xETH_ADDR'
        vi.mocked(swapPayoutAddressOn).mockImplementation(
            () => payoutState.address,
        )
    })

    it('does not reopen a swap for an account with no swap chain', async () => {
        swapOptionsState.current = []
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'swap',
            chainId: 'algorand',
            accountAddress: 'LEDGER_ADDR',
            assetInId: '0',
            assetOutId: '31566704',
            payAmount: '2.5',
            createdAt: Date.now(),
        })
        const navigate = vi.fn()

        const { result } = renderHook(() => useTabResume(navigate))
        result.current()
        await flush()

        expect(navigate).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
    })

    it('does not reopen a swap while the swap capability is off', async () => {
        capabilityState.turnOff('swap')
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'swap',
            chainId: 'algorand',
            accountAddress: 'LEDGER_ADDR',
            assetInId: '0',
            assetOutId: '31566704',
            payAmount: '2.5',
            createdAt: Date.now(),
        })
        const navigate = vi.fn()

        const { result } = renderHook(() => useTabResume(navigate))
        result.current()
        await flush()

        expect(navigate).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
    })

    it('reopens the swap on the same account with its pair and amount', async () => {
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'swap',
            chainId: 'algorand',
            accountAddress: 'LEDGER_ADDR',
            assetInId: '0',
            assetOutId: '31566704',
            payAmount: '2.5',
            createdAt: Date.now(),
        })
        const navigate = vi.fn()
        const { result } = renderHook(() => useTabResume(navigate))

        result.current()

        await waitFor(() =>
            expect(navigate).toHaveBeenCalledWith('TabBar', {
                screen: 'Swap',
                params: {
                    assetIn: { chainId: 'algorand', assetId: '0' },
                    assetOut: { chainId: 'algorand', assetId: '31566704' },
                    payAmount: '2.5',
                },
            }),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('ledger-id')
        expect(
            mockSetSelectedAccountId.mock.invocationCallOrder[0],
        ).toBeLessThan(navigate.mock.invocationCallOrder[0])
        expect(takeEntryPoint('swap')).toBe('resume')
    })

    it('reopens a swap moved to another source chain on that chain', async () => {
        swapOptionsState.current = [
            { chainId: 'ethereum', isEnabled: true },
            { chainId: 'base', isEnabled: true },
        ]
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'swap',
            chainId: 'base',
            accountAddress: '0xETH_ADDR',
            assetInId: 'native',
            assetOutId: '0xUSDC',
            payAmount: '0.5',
            createdAt: Date.now(),
        })
        const navigate = vi.fn()
        const { result } = renderHook(() => useTabResume(navigate))

        result.current()

        await waitFor(() =>
            expect(navigate).toHaveBeenCalledWith('TabBar', {
                screen: 'Swap',
                params: {
                    assetIn: { chainId: 'base', assetId: 'native' },
                    assetOut: { chainId: 'base', assetId: '0xUSDC' },
                    payAmount: '0.5',
                },
            }),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('eth-id')
    })

    it('does not reopen a swap on a chain the account can no longer pay from', async () => {
        swapOptionsState.current = [
            { chainId: 'ethereum', isEnabled: true },
            { chainId: 'base', isEnabled: false },
        ]
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'swap',
            chainId: 'base',
            accountAddress: '0xETH_ADDR',
            assetInId: 'native',
            assetOutId: '0xUSDC',
            payAmount: '0.5',
            createdAt: Date.now(),
        })
        const navigate = vi.fn()

        const { result } = renderHook(() => useTabResume(navigate))
        result.current()
        await flush()

        expect(navigate).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
    })

    describe('a cross-chain swap', () => {
        const RECEIVE_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' }
        const crossChainIntent = (payoutAddress = '0xETH_ADDR') => ({
            flow: 'swap',
            chainId: 'algorand',
            accountAddress: 'LEDGER_ADDR',
            assetInId: '0',
            assetOutId: 'native',
            receive: {
                scope: RECEIVE_SCOPE,
                accountAddress: payoutAddress,
            },
            payAmount: '2.5',
            createdAt: Date.now(),
        })

        it('reopens on both chains, paying the swap account', async () => {
            mockTakeTabResumeIntent.mockResolvedValue(crossChainIntent())
            const navigate = vi.fn()
            const { result } = renderHook(() => useTabResume(navigate))

            result.current()

            await waitFor(() =>
                expect(navigate).toHaveBeenCalledWith('TabBar', {
                    screen: 'Swap',
                    params: {
                        assetIn: { chainId: 'algorand', assetId: '0' },
                        receive: {
                            scope: RECEIVE_SCOPE,
                            assetId: 'native',
                        },
                        payAmount: '2.5',
                    },
                }),
            )
            expect(mockSetSelectedAccountId).toHaveBeenCalledWith('ledger-id')
        })

        it('does not reopen when the swap account no longer pays out there', async () => {
            payoutState.address = undefined
            mockTakeTabResumeIntent.mockResolvedValue(crossChainIntent())
            const navigate = vi.fn()

            const { result } = renderHook(() => useTabResume(navigate))
            result.current()
            await flush()

            expect(navigate).not.toHaveBeenCalled()
            expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        })

        it('does not reopen when the swap account pays out to another address', async () => {
            payoutState.address = '0xOTHER_ADDR'
            mockTakeTabResumeIntent.mockResolvedValue(crossChainIntent())
            const navigate = vi.fn()

            const { result } = renderHook(() => useTabResume(navigate))
            result.current()
            await flush()

            expect(navigate).not.toHaveBeenCalled()
            expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        })
    })

    it('reopens the send sheet prefilled with asset, amount, recipient and note', async () => {
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'send',
            chainId: 'algorand',
            accountAddress: 'LEDGER_ADDR',
            assetId: '0',
            destination: 'RECEIVER',
            amount: '1.25',
            note: 'rent',
            createdAt: Date.now(),
        })
        const { result } = renderHook(() => useTabResume(vi.fn()))

        result.current()

        await waitFor(() =>
            expect(mockOpenSendFunds).toHaveBeenCalledWith({
                asset: { chainId: 'algorand', assetId: '0' },
                destination: 'RECEIVER',
                amount: new Decimal('1.25'),
                note: 'rent',
                shouldContinueToConfirm: true,
            }),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('ledger-id')
    })

    it('reopens a send on the chain it ran on', async () => {
        mockTakeTabResumeIntent.mockResolvedValue({
            flow: 'send',
            chainId: 'ethereum',
            accountAddress: '0xETH_ADDR',
            assetId: '0xTOKEN',
            destination: '0xRECEIVER',
            amount: '3',
            createdAt: Date.now(),
        })
        const { result } = renderHook(() => useTabResume(vi.fn()))

        result.current()

        await waitFor(() =>
            expect(mockOpenSendFunds).toHaveBeenCalledWith(
                expect.objectContaining({
                    asset: { chainId: 'ethereum', assetId: '0xTOKEN' },
                }),
            ),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('eth-id')
    })

    it.each([
        [
            'an expired hand-over',
            {
                flow: 'send',
                chainId: 'algorand',
                accountAddress: 'LEDGER_ADDR',
                assetId: '0',
                destination: 'RECEIVER',
                amount: '1',
                createdAt: Date.now() - TAB_RESUME_MAX_AGE_MS - 1,
            },
        ],
        [
            'an account no longer in the wallet',
            {
                flow: 'send',
                chainId: 'algorand',
                accountAddress: 'REMOVED_ADDR',
                assetId: '0',
                destination: 'RECEIVER',
                amount: '1',
                createdAt: Date.now(),
            },
        ],
        [
            'a record stored before it named a chain',
            {
                flow: 'send',
                accountAddress: 'LEDGER_ADDR',
                assetId: '0',
                destination: 'RECEIVER',
                amount: '1',
                createdAt: Date.now(),
                chainId: undefined,
            },
        ],
        [
            'a malformed record',
            {
                flow: 'swap',
                chainId: 'algorand',
                accountAddress: 'LEDGER_ADDR',
                createdAt: Date.now(),
            },
        ],
        [
            'a cross-chain record with a malformed receive target',
            {
                flow: 'swap',
                chainId: 'algorand',
                accountAddress: 'LEDGER_ADDR',
                assetInId: '0',
                assetOutId: 'native',
                receive: { scope: { chainId: 'ethereum' } },
                payAmount: '2.5',
                createdAt: Date.now(),
            },
        ],
        ['nothing handed over', null],
    ])('opens nothing for %s', async (_label, stored) => {
        mockTakeTabResumeIntent.mockResolvedValue(stored)
        const navigate = vi.fn()
        const { result } = renderHook(() => useTabResume(navigate))

        result.current()
        await flush()

        expect(navigate).not.toHaveBeenCalled()
        expect(mockOpenSendFunds).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
    })
})

describe('useTabResumeResultToast (web)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        surfaceState.current = 'popup'
    })

    it("shows the finished flow's success toast in the reopened popup", async () => {
        mockTakeTabResumeResult.mockResolvedValue({
            title: 'Swap Complete',
            body: 'ALGO to USDC swap successfully completed',
            createdAt: Date.now(),
        })

        renderHook(() => useTabResumeResultToast())

        await waitFor(() =>
            expect(mockSuccessToast).toHaveBeenCalledWith(
                'Swap Complete',
                'ALGO to USDC swap successfully completed',
            ),
        )
    })

    it('leaves the result alone outside the toolbar popup', async () => {
        surfaceState.current = 'expanded'

        renderHook(() => useTabResumeResultToast())
        await flush()

        expect(mockTakeTabResumeResult).not.toHaveBeenCalled()
    })

    it('drops a result from a popup the browser never reopened', async () => {
        mockTakeTabResumeResult.mockResolvedValue({
            title: 'Swap Complete',
            body: 'done',
            createdAt: Date.now() - TAB_RESUME_RESULT_MAX_AGE_MS - 1,
        })

        renderHook(() => useTabResumeResultToast())
        await flush()

        expect(mockSuccessToast).not.toHaveBeenCalled()
    })
})
