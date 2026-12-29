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

import { CALL_OUTCOMES, holdNextCall } from '@test-utils/heldCall'
import { renderHook, act, waitFor } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setLateResultsAllowed } from '@perawallet/wallet-core-device'
import { Decimal } from 'decimal.js'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

const mockFunnel = vi.hoisted(() => ({
    depositStarted: vi.fn(),
    depositCompleted: vi.fn(),
    depositFailed: vi.fn(),
}))
vi.mock('../../../utils/cardFunnel', () => ({ cardFunnel: mockFunnel }))

const mockDeposit = vi.fn()
const mockDepositErrorToast = vi.fn()
const mockGoBack = vi.fn()
const mockSuccessToast = vi.fn()
const mockErrorToast = vi.fn()
const mockInvalidate = vi.fn()
const mockRequestSheet = vi.fn()
const mockNavigate = vi.fn()
const mockExecuteSwap = vi.fn()
const mockSwap = vi.hoisted(() => ({
    quote: null as unknown,
    rate: null as string | null,
    usdcOut: null as unknown,
    isQuoteFetching: false,
    isSwapping: false,
    quoteError: null as unknown,
}))
const mockBalances = vi.hoisted(() => ({ usdc: '320.32', algo: '10' }))

let mockNetwork = 'mainnet'

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useSelectedScope: (chainId: string) => ({
        chainId,
        networkId: mockNetwork,
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<object>()),
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
    useAccountBalancesQuery: () => ({
        accountBalances: new Map([
            [
                'ADDR',
                {
                    assetBalances: [
                        {
                            assetId: 'usdc-id',
                            amount: new Decimal(mockBalances.usdc),
                        },
                        {
                            assetId: 'algo-id',
                            amount: new Decimal(mockBalances.algo),
                        },
                    ],
                },
            ],
        ]),
    }),
    useAccountBalancesInvalidator: () => ({ invalidate: mockInvalidate }),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    // Mirrors the real getKnownAssetId: `null` off the Pera-backed lane. A
    // constant id would route straight past this hook's `=== null` guards.
    getKnownAssetId: (
        _key: string,
        { networkId: network }: { networkId: string },
    ) => (network === 'mainnet' || network === 'testnet' ? 'usdc-id' : null),
    useAssetsQuery: () => ({
        data: new Map([
            ['usdc-id', { assetId: 'usdc-id', decimals: 6, unitName: 'USDC' }],
            ['algo-id', { assetId: 'algo-id', decimals: 6, unitName: 'ALGO' }],
        ]),
    }),
}))

vi.mock('../useCardAddFundsSwap', () => ({
    useCardAddFundsSwap: () => ({
        quote: mockSwap.quote,
        rate: mockSwap.rate,
        usdcOut: mockSwap.usdcOut,
        isQuoteFetching: mockSwap.isQuoteFetching,
        quoteError: mockSwap.quoteError,
        isSwapping: mockSwap.isSwapping,
        executeSwap: mockExecuteSwap,
    }),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mockRequestSheet }),
}))

vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return {
        ...actual,
        useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    }
})

vi.mock('../../../components/CardSelectAssetContent', () => ({
    CardSelectAssetContent: () => null,
}))

vi.mock('../../../hooks', () => ({
    useCardFundingAccount: () => ({
        id: 'main',
        name: 'Main Account',
        custody: { kind: 'local', seed: null },
        chains: { algorand: { address: 'ADDR' } },
    }),
    useCardManualDeposit: () => ({
        deposit: mockDeposit,
        isDepositing: false,
    }),
    useCardErrorToast: () => mockDepositErrorToast,
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: mockSuccessToast,
        errorToast: mockErrorToast,
        infoToast: vi.fn(),
        showToast: vi.fn(),
    }),
}))

vi.mock('react-i18next', async () => {
    const actual = await vi.importActual<object>('react-i18next')
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string) => key,
            i18n: { changeLanguage: vi.fn(), language: 'en' },
        }),
    }
})

import { useCardAddFundsScreen } from '../useCardAddFundsScreen'
import { registerAlgorandCardAdapter } from '@test-utils/cardChainAdapter'

const type = (
    result: { current: ReturnType<typeof useCardAddFundsScreen> },
    keys: string[],
) => keys.forEach(key => act(() => result.current.handleKey(key)))

beforeEach(() => {
    setLateResultsAllowed(true)
    registerAlgorandCardAdapter()
})

describe('useCardAddFundsScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockNetwork = 'mainnet'
        mockSwap.quote = null
        mockSwap.rate = null
        mockSwap.usdcOut = null
        mockSwap.isQuoteFetching = false
        mockSwap.isSwapping = false
        mockSwap.quoteError = null
        mockBalances.usdc = '320.32'
        mockBalances.algo = '10'
        mockDeposit.mockResolvedValue({ txIds: ['TX1'] })
        mockExecuteSwap.mockResolvedValue({ kind: 'success' })
    })

    it('defaults to USDC mode using the active account and its USDC balance', () => {
        const { result } = renderHook(() => useCardAddFundsScreen())

        expect(result.current.isUsdc).toBe(true)
        expect(result.current.fundingAccount?.chains.algorand?.address).toBe(
            'ADDR',
        )
        expect(result.current.balanceDisplay).toBe('320.32')
        expect(result.current.rate).toBeNull()
    })

    it('never shows more USDC than the account holds', () => {
        mockBalances.usdc = '10.006'

        const { result } = renderHook(() => useCardAddFundsScreen())

        expect(result.current.balanceDisplay).toBe('10.00')
    })

    describe('with another asset picked', () => {
        const renderWithAlgo = async () => {
            mockRequestSheet.mockResolvedValue('algo-id')
            const { result } = renderHook(() => useCardAddFundsScreen())
            await act(async () => {
                await result.current.onSelectAsset()
            })
            return result
        }

        it.each(['1.996', '0.0012'])(
            'shows a balance of %s whole',
            async balance => {
                mockBalances.algo = balance

                const result = await renderWithAlgo()

                expect(result.current.balanceDisplay).toBe(balance)
            },
        )

        it('shows no USDC figure and the reason when the quote failed', async () => {
            mockSwap.quoteError = { failure: { kind: 'unavailable' } }
            const result = await renderWithAlgo()
            expect(result.current.secondaryDisplay).toBe('0.00 USDC')

            type(result, ['5'])

            expect(result.current.secondaryDisplay).toBe('— USDC')
            expect(result.current.quoteError).toBe(mockSwap.quoteError)
        })
    })

    it('enables Deposit only for a positive amount within balance', () => {
        const { result } = renderHook(() => useCardAddFundsScreen())

        expect(result.current.isDepositDisabled).toBe(true)
        type(result, ['5'])
        expect(result.current.isDepositDisabled).toBe(false)
    })

    it('USDC Deposit transfers to the card and returns to the previous screen', async () => {
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])

        act(() => result.current.handleDeposit())

        await waitFor(() => expect(mockDeposit).toHaveBeenCalled())
        expect(mockDeposit.mock.calls[0][0].amount.toFixed()).toBe('5')
        expect(mockSuccessToast).toHaveBeenCalled()
        expect(mockGoBack).toHaveBeenCalled()
        expect(mockExecuteSwap).not.toHaveBeenCalled()
        const usdc = new Decimal(5)
        expect(mockFunnel.depositStarted.mock.calls).toEqual([['direct', usdc]])
        expect(mockFunnel.depositCompleted.mock.calls).toEqual([['direct']])
        expect(mockFunnel.depositFailed).not.toHaveBeenCalled()
    })

    it('reports no result for a deposit that outlived the consent it began under', async () => {
        mockDeposit.mockImplementationOnce(async () =>
            setLateResultsAllowed(false),
        )
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])
        act(() => result.current.handleDeposit())

        await waitFor(() => expect(mockSuccessToast).toHaveBeenCalled())
        expect(mockFunnel.depositCompleted).not.toHaveBeenCalled()
    })

    it('surfaces a failed deposit and stays on the screen', async () => {
        mockDeposit.mockRejectedValueOnce(new Error('algod said no'))
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])

        act(() => result.current.handleDeposit())

        await waitFor(() => expect(mockDepositErrorToast).toHaveBeenCalled())
        expect(mockSuccessToast).not.toHaveBeenCalled()
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    it('leaves the screen when the deposit was sent but not confirmed', async () => {
        const unknown = new SubmissionError(
            ['TX1'],
            'unknown-outcome',
            Object.assign(new Error('not confirmed'), {
                code: 'confirmation_unknown',
            }),
        )
        mockDeposit.mockRejectedValueOnce(unknown)
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])

        act(() => result.current.handleDeposit())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1))
        expect(mockDepositErrorToast).toHaveBeenCalledExactlyOnceWith(unknown)
        expect(mockFunnel.depositFailed.mock.calls).toEqual([
            ['direct', unknown],
        ])
        expect(mockFunnel.depositCompleted).not.toHaveBeenCalled()
        expect(mockSuccessToast).not.toHaveBeenCalled()
    })

    // Backing out of the signing review is a user action, not a failure.
    it('stays silent when the user rejects the signing review', async () => {
        mockDeposit.mockRejectedValueOnce(new UserRejectedSigningError())
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])

        act(() => result.current.handleDeposit())

        await waitFor(() => expect(mockDeposit).toHaveBeenCalled())
        expect(mockDepositErrorToast).not.toHaveBeenCalled()
        expect(mockSuccessToast).not.toHaveBeenCalled()
    })

    it('selecting a non-USDC asset switches to swap mode and navigates to confirm on Deposit', async () => {
        mockRequestSheet.mockResolvedValue('algo-id')
        mockSwap.quote = { quoteId: 'q1' }
        const { result } = renderHook(() => useCardAddFundsScreen())

        await act(async () => {
            await result.current.onSelectAsset()
        })

        expect(result.current.isUsdc).toBe(false)
        expect(result.current.sourceAsset?.unitName).toBe('ALGO')
        expect(result.current.balanceDisplay).toBe('10.00')

        type(result, ['5'])
        expect(result.current.isDepositDisabled).toBe(false)

        act(() => result.current.handleDeposit())

        expect(mockNavigate).toHaveBeenCalledWith('CardConfirmSwap', {
            sourceAssetId: 'algo-id',
            amount: '5',
        })
        expect(mockExecuteSwap).not.toHaveBeenCalled()
    })

    it('deposits nothing on a network with no known USDC id', () => {
        // usdcAssetId is null there, so nothing is picked either: the screen
        // must not claim USDC mode, must not fire the deposit mutation, and
        // must not navigate to a confirm screen with a null source asset.
        mockNetwork = 'betanet'
        const { result } = renderHook(() => useCardAddFundsScreen())
        type(result, ['5'])

        act(() => result.current.handleDeposit())

        expect(result.current.isUsdc).toBe(false)
        expect(mockDeposit).not.toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('keeps Deposit disabled in swap mode until a quote resolves', async () => {
        mockRequestSheet.mockResolvedValue('algo-id')
        mockSwap.quote = null
        const { result } = renderHook(() => useCardAddFundsScreen())

        await act(async () => {
            await result.current.onSelectAsset()
        })
        type(result, ['5'])

        expect(result.current.isDepositDisabled).toBe(true)
    })

    it.each(CALL_OUTCOMES)(
        'deposits once for two taps, and takes another after one that %s',
        async (_outcome, failure) => {
            const held = holdNextCall(mockDeposit, { txIds: ['TX1'] })
            const { result } = renderHook(() => useCardAddFundsScreen())
            type(result, ['5'])

            act(() => {
                result.current.handleDeposit()
                result.current.handleDeposit()
            })

            expect(mockDeposit).toHaveBeenCalledTimes(1)
            expect(mockFunnel.depositStarted).toHaveBeenCalledTimes(1)

            await act(async () => held.settle(failure))
            await act(async () => result.current.handleDeposit())

            expect(mockDeposit).toHaveBeenCalledTimes(2)
        },
    )
})
