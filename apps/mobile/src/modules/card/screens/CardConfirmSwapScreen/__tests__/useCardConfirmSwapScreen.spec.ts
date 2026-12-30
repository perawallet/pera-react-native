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
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { renderHook, act, waitFor } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setLateResultsAllowed } from '@perawallet/wallet-core-device'
import { Decimal } from 'decimal.js'
import {
    CardEarlierTransactionPendingError,
    CardEscrowOtherNetworkError,
    useCardStore,
} from '@perawallet/wallet-core-card'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

const mockFunnel = vi.hoisted(() => ({
    depositCompleted: vi.fn(),
    depositFailed: vi.fn(),
}))
vi.mock('../../../utils/cardFunnel', () => ({ cardFunnel: mockFunnel }))

const mockSwapFunnel = vi.hoisted(() => ({
    open: vi.fn(),
    leave: vi.fn(),
    reviewed: vi.fn(),
}))
vi.mock('@perawallet/wallet-core-swaps', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-swaps')),
    swapFunnel: mockSwapFunnel,
}))

const mockGoBack = vi.fn()
const mockPop = vi.fn()
const mockSuccessToast = vi.fn()
const mockErrorToast = vi.fn()
const mockInvalidate = vi.fn()
const mockExecuteSwap = vi.fn()
const mockRefreshQuote = vi.fn()
const mockInfoToast = vi.fn()
const mockDeposit = vi.fn()
const mockReadBalance = vi.fn()
const mockWaitCredit = vi.fn()
const mockDepositError = vi.fn()
const mockSwap = vi.hoisted(() => ({
    quote: null as unknown,
    isQuoteFetching: false,
    isSwapping: false,
}))
const mockHighImpact = vi.hoisted(() => ({ value: 5 }))

vi.mock('@react-navigation/native', async () => {
    const { useEffect } = await vi.importActual<typeof import('react')>('react')
    return {
        useFocusEffect: (effect: () => () => void) =>
            useEffect(effect, [effect]),
        useRoute: () => ({
            params: { sourceAssetId: 'algo-id', amount: '5' },
        }),
        useNavigation: () => ({ goBack: mockGoBack, pop: mockPop }),
    }
})

let mockNetwork = 'mainnet'

// Captures what the screen hands the swap hook, so the "no known USDC id"
// branch can be asserted on the `enabled` flag it computes.
const mockSwapParams = vi.hoisted(() => ({
    current: undefined as { enabled: boolean; usdcAssetId: string } | undefined,
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useSelectedScope: (chainId: string) => ({
        chainId,
        networkId: mockNetwork,
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
    useAccountBalancesInvalidator: () => ({ invalidate: mockInvalidate }),
}))

vi.mock('../../../hooks', () => ({
    useCardFundingAccount: () => ({
        id: 'funding',
        custody: { kind: 'local', seed: null },
        chains: { algorand: { address: 'ADDR' } },
    }),
    useCardManualDeposit: () => ({ deposit: mockDeposit, isDepositing: false }),
    useCardErrorToast: () => mockDepositError,
}))

vi.mock('@perawallet/wallet-core-card', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-card')),
    // Mirrors the Algorand adapter: `null` off the Pera-backed lane, so the
    // hook's `usdcAssetId !== null` gate is actually reachable here.
    getCardSettlementAssetId: ({ networkId }: { networkId: string }) =>
        networkId === 'mainnet' || networkId === 'testnet' ? 'usdc-id' : null,
    useCardUsdcCreditQuery: () => ({
        readUsdcBalance: mockReadBalance,
        waitForUsdcCredit: mockWaitCredit,
    }),
}))

vi.mock('@perawallet/wallet-core-remote-config', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-remote-config')
    >()),
    useRemoteConfig: () => ({ getNumberValue: () => mockHighImpact.value }),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useAssetsQuery: () => ({
        data: new Map([
            ['usdc-id', { assetId: 'usdc-id', decimals: 6, unitName: 'USDC' }],
            ['algo-id', { assetId: 'algo-id', decimals: 6, unitName: 'ALGO' }],
        ]),
    }),
    formatAssetAmount: (
        amount: { toString: () => string },
        asset: { unitName?: string },
    ) => `${amount.toString()} ${asset.unitName ?? ''}`.trim(),
}))

vi.mock('../../CardAddFundsScreen/useCardAddFundsSwap', () => ({
    useCardAddFundsSwap: (params: {
        enabled: boolean
        usdcAssetId: string
    }) => {
        mockSwapParams.current = params
        return {
            quote: mockSwap.quote,
            rate: null,
            usdcOut: null,
            isQuoteFetching: mockSwap.isQuoteFetching,
            isSwapping: mockSwap.isSwapping,
            executeSwap: mockExecuteSwap,
            refreshQuote: mockRefreshQuote,
        }
    },
}))

const { mockPlaySuccess } = vi.hoisted(() => ({ mockPlaySuccess: vi.fn() }))

vi.mock('@hooks/useTransactionOutcomeHaptics', () => ({
    useTransactionOutcomeHaptics: () => ({ playSuccess: mockPlaySuccess }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: mockSuccessToast,
        errorToast: mockErrorToast,
        infoToast: mockInfoToast,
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

import { useCardConfirmSwapScreen } from '../useCardConfirmSwapScreen'

const QUOTE = {
    quoteId: 'q1',
    request: { slippage: '0.5' },
    amountIn: new Decimal('200'),
    amountOut: new Decimal('60'),
    minimumAmountOut: new Decimal('59'),
    priceImpact: new Decimal('0.306'),
    fees: [],
    assetIn: { unitName: 'ALGO', decimals: 6 },
    assetOut: { unitName: 'USDC', decimals: 6 },
}

describe('useCardConfirmSwapScreen', () => {
    beforeEach(() => {
        setLateResultsAllowed(true)
        vi.clearAllMocks()
        mockNetwork = 'mainnet'
        useCardStore.setState({
            escrowCardAddress: 'CARD',
            escrowCardScopeKey: toScopeKey({
                chainId: 'algorand',
                networkId: 'mainnet',
            }),
        })
        mockSwapParams.current = undefined
        mockSwap.quote = null
        mockSwap.isQuoteFetching = false
        mockSwap.isSwapping = false
        mockExecuteSwap.mockResolvedValue({ kind: 'success' })
        mockReadBalance.mockResolvedValue(1_000_000n)
        mockWaitCredit.mockResolvedValue(60_000_000n)
        mockDeposit.mockResolvedValue({ txIds: ['DEP'] })
        mockDepositError.mockResolvedValue(undefined)
    })

    it('keeps the swap disabled when the network has no known USDC id', () => {
        mockNetwork = 'betanet'
        renderHook(() => useCardConfirmSwapScreen())

        // Nothing to swap INTO there, so the quote must never be requested.
        expect(mockSwapParams.current).toMatchObject({
            enabled: false,
            usdcAssetId: '',
        })
    })

    it('enables the swap on a network that has a known USDC id', () => {
        renderHook(() => useCardConfirmSwapScreen())

        expect(mockSwapParams.current).toMatchObject({
            enabled: true,
            usdcAssetId: 'usdc-id',
        })
    })

    it('lists both steps as pending before anything is confirmed', () => {
        mockSwap.quote = QUOTE
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        expect(result.current.steps).toEqual([
            { id: 'swap', stepNumber: 1, status: 'pending', isBusy: false },
            { id: 'deposit', stepNumber: 2, status: 'pending', isBusy: false },
        ])
    })

    it('disables Confirm and shows loading while the quote is still fetching', () => {
        mockSwap.isQuoteFetching = true
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        expect(result.current.isQuoteLoading).toBe(true)
        expect(result.current.isConfirmDisabled).toBe(true)
    })

    it('reports no deposit when consent ended during the swap before it', async () => {
        mockSwap.quote = QUOTE
        mockReadBalance.mockImplementationOnce(async () => 1_000_000n)
        mockWaitCredit.mockImplementationOnce(async () => {
            setLateResultsAllowed(false)
            return 60_000_000n
        })
        const { result } = renderHook(() => useCardConfirmSwapScreen())
        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockPop).toHaveBeenCalledWith(2))
        expect(mockFunnel.depositCompleted).not.toHaveBeenCalled()
    })

    it('swaps, waits for the USDC to land, deposits exactly that, and goes back', async () => {
        mockSwap.quote = QUOTE
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        expect(result.current.isConfirmDisabled).toBe(false)
        act(() => result.current.handleConfirm())

        // Both Add Funds and Confirm are popped, straight back to the card.
        await waitFor(() => expect(mockPop).toHaveBeenCalledWith(2))
        expect(mockExecuteSwap).toHaveBeenCalled()
        // The balance is snapshotted before the swap; the wait needs at least
        // the quote's guaranteed minimum on top of it.
        expect(mockReadBalance).toHaveBeenCalledWith('ADDR')
        expect(mockWaitCredit).toHaveBeenCalledWith({
            address: 'ADDR',
            before: 1_000_000n,
            minimum: 59n,
        })
        const [{ amount }] = mockDeposit.mock.calls[0] as [{ amount: Decimal }]
        expect(amount.toFixed(2)).toBe('60.00')
        expect(mockSuccessToast).toHaveBeenCalledWith(
            'peraCard.add_funds.deposit_success_title',
            'peraCard.add_funds.swap_deposit_success_body',
        )
        // With the deposit's toast, not the swap before it.
        expect(mockPlaySuccess).toHaveBeenCalledTimes(1)
        expect(mockInvalidate).toHaveBeenCalled()
        expect(result.current.step).toBe('idle')
        expect(mockFunnel.depositCompleted.mock.calls).toEqual([['swap']])
        expect(mockFunnel.depositFailed).not.toHaveBeenCalled()
    })

    it('reports the swap as one opened from the card, reviewed once', () => {
        const { rerender, unmount } = renderHook(() =>
            useCardConfirmSwapScreen(),
        )
        expect(mockSwapFunnel.open.mock.calls).toEqual([
            ['card_add_funds', 'algorand'],
        ])
        expect(mockSwapFunnel.reviewed).not.toHaveBeenCalled()

        mockSwap.quote = QUOTE
        rerender()
        mockSwap.quote = { ...QUOTE, quoteId: 'q2' }
        rerender()
        expect(mockSwapFunnel.reviewed.mock.calls).toEqual([[QUOTE]])

        unmount()
        expect(mockSwapFunnel.leave).toHaveBeenCalledTimes(1)
    })

    it.each([toScopeKey({ chainId: 'algorand', networkId: 'testnet' }), null])(
        'swaps nothing for a card recorded on %s',
        async escrowCardScopeKey => {
            useCardStore.setState({ escrowCardScopeKey })
            mockSwap.quote = QUOTE
            const { result } = renderHook(() => useCardConfirmSwapScreen())

            act(() => result.current.handleConfirm())

            await waitFor(() =>
                expect(mockDepositError).toHaveBeenCalledExactlyOnceWith(
                    expect.any(CardEscrowOtherNetworkError),
                ),
            )
            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(mockReadBalance).not.toHaveBeenCalled()
            expect(result.current.step).toBe('idle')
        },
    )

    it('says so and stays ready when the balance read before the swap fails', async () => {
        mockSwap.quote = QUOTE
        const failure = new Error('algod down')
        mockReadBalance.mockRejectedValueOnce(failure)
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        // Busy from the tap on, so a slow read can't be tapped past.
        expect(result.current.isConfirmDisabled).toBe(true)
        await waitFor(() =>
            expect(mockDepositError).toHaveBeenCalledWith(failure),
        )
        expect(result.current.step).toBe('idle')
        expect(result.current.isConfirmDisabled).toBe(false)
        expect(mockExecuteSwap).not.toHaveBeenCalled()
    })

    it.each([
        ['4.99', false],
        ['5', true],
    ])('flags a price impact of %s%% as high: %s', (priceImpact, expected) => {
        mockSwap.quote = { ...QUOTE, priceImpact: new Decimal(priceImpact) }
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        expect(result.current.priceImpactWarning !== null).toBe(expected)
    })

    it.each([
        ['a very high', new Decimal('12')],
        ['an unknown', null],
    ])(
        'swaps nothing on %s price impact until it is acknowledged',
        async (_, priceImpact) => {
            mockSwap.quote = { ...QUOTE, priceImpact }
            const { result } = renderHook(() => useCardConfirmSwapScreen())
            expect(result.current.isConfirmDisabled).toBe(true)

            act(() => result.current.handleConfirm())
            expect(result.current.step).toBe('idle')
            expect(mockExecuteSwap).not.toHaveBeenCalled()

            act(() => result.current.togglePriceImpactAcknowledgement())
            expect(result.current.isConfirmDisabled).toBe(false)
            act(() => result.current.handleConfirm())

            await waitFor(() => expect(mockExecuteSwap).toHaveBeenCalled())
        },
    )

    it('asks again when the refreshed quote has a worse price impact', () => {
        mockSwap.quote = { ...QUOTE, priceImpact: new Decimal('6') }
        const { result, rerender } = renderHook(() =>
            useCardConfirmSwapScreen(),
        )
        act(() => result.current.togglePriceImpactAcknowledgement())

        mockSwap.quote = { ...QUOTE, priceImpact: new Decimal('9') }
        rerender()

        expect(result.current.isConfirmDisabled).toBe(true)
    })

    const losing = (percent: number) => ({
        ...QUOTE,
        priceImpact: null,
        amountInUsdValue: '100',
        amountOutUsdValue: String(100 - percent),
    })

    it('can confirm a small USD loss straight away', () => {
        mockSwap.quote = losing(1)
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        expect(result.current.priceImpactWarning).toBeNull()
        expect(result.current.isConfirmDisabled).toBe(false)
    })

    it('swaps nothing on a large USD loss until it is acknowledged', async () => {
        mockSwap.quote = losing(8)
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())
        expect(result.current.step).toBe('idle')
        expect(mockExecuteSwap).not.toHaveBeenCalled()

        act(() => result.current.togglePriceImpactAcknowledgement())
        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockExecuteSwap).toHaveBeenCalled())
    })

    it('asks again when the refreshed quote loses more USD value', () => {
        mockSwap.quote = losing(6)
        const { result, rerender } = renderHook(() =>
            useCardConfirmSwapScreen(),
        )
        act(() => result.current.togglePriceImpactAcknowledgement())

        mockSwap.quote = losing(9)
        rerender()

        expect(result.current.isConfirmDisabled).toBe(true)
    })

    it('follows a remote limit that warns earlier', () => {
        mockHighImpact.value = 3
        mockSwap.quote = { ...QUOTE, priceImpact: new Decimal('4') }
        const { result } = renderHook(() => useCardConfirmSwapScreen())
        mockHighImpact.value = 5

        expect(result.current.priceImpactWarning?.kind).toBe('very-high')
    })

    it.each([0, 10])(
        'still warns at five percent when the remote limit is %s',
        remote => {
            mockHighImpact.value = remote
            mockSwap.quote = { ...QUOTE, priceImpact: new Decimal('5') }
            const { result } = renderHook(() => useCardConfirmSwapScreen())
            mockHighImpact.value = 5

            expect(result.current.priceImpactWarning?.kind).toBe('very-high')
        },
    )

    it('offers a deposit retry without discarding the completed swap when the card owner check fails', async () => {
        mockSwap.quote = QUOTE
        const { CardOwnerMismatchError } = await vi.importActual<
            typeof import('@perawallet/wallet-core-card')
        >('@perawallet/wallet-core-card')
        const mismatch = new CardOwnerMismatchError()
        mockDeposit.mockRejectedValueOnce(mismatch)
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(result.current.step).toBe('deposit-failed'))
        expect(mockDepositError).toHaveBeenCalledExactlyOnceWith(mismatch)
        expect(mockFunnel.depositFailed.mock.calls).toEqual([
            ['swap', mismatch],
        ])
        expect(mockPop).not.toHaveBeenCalled()
        expect(mockPlaySuccess).not.toHaveBeenCalled()
        // The swap is kept as done so only the deposit reads as the problem.
        expect(result.current.steps.map(row => row.status)).toEqual([
            'done',
            'failed',
        ])

        act(() => result.current.handleRetryDeposit())

        await waitFor(() => expect(mockPop).toHaveBeenCalledWith(2))
        // The credited amount is remembered, so the retry deposits without
        // re-running the swap or the wait.
        expect(mockExecuteSwap).toHaveBeenCalledTimes(1)
        expect(mockWaitCredit).toHaveBeenCalledTimes(1)
        expect(mockDeposit).toHaveBeenCalledTimes(2)
    })

    it('says a sent deposit is unconfirmed and checks it again for the same amount', async () => {
        mockSwap.quote = QUOTE
        const unknown = new SubmissionError(
            ['TX1'],
            'unknown-outcome',
            Object.assign(new Error('not confirmed'), {
                code: 'confirmation_unknown',
            }),
        )
        mockDeposit.mockRejectedValueOnce(unknown)
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() =>
            expect(result.current.step).toBe('deposit-unconfirmed'),
        )
        expect(mockDepositError).toHaveBeenCalledExactlyOnceWith(unknown)
        expect(result.current.steps.map(row => row.status)).toEqual([
            'done',
            'active',
        ])
        expect(result.current.noteKey).toBe(
            'peraCard.confirmation_pending.body',
        )
        expect(result.current.retryButtonKey).toBe(
            'peraCard.confirmation_pending.check_button',
        )

        act(() => result.current.handleRetryDeposit())

        await waitFor(() => expect(mockPop).toHaveBeenCalledWith(2))
        const [[first], [second]] = mockDeposit.mock.calls
        expect(second.amount).toEqual(first.amount)
        expect(mockExecuteSwap).toHaveBeenCalledTimes(1)
    })

    it.each([
        [['TX1'], 'peraCard.confirmation_pending.check_button'],
        [[], 'peraCard.add_funds.swap_deposit_retry_button'],
    ])(
        'does not claim an unanswered deposit was sent (ids: %j)',
        async (txIds, retryButtonKey) => {
            mockSwap.quote = QUOTE
            mockDeposit.mockRejectedValueOnce(
                new SubmissionError(
                    txIds,
                    'unknown-outcome',
                    Object.assign(new Error('no answer'), {
                        code: 'network_unavailable',
                    }),
                    { isUnanswered: true },
                ),
            )
            const { result } = renderHook(() => useCardConfirmSwapScreen())

            act(() => result.current.handleConfirm())

            await waitFor(() =>
                expect(result.current.step).toBe('deposit-unconfirmed'),
            )
            expect(result.current.noteKey).toBe(
                'errors.submission.unknown_outcome.body',
            )
            expect(result.current.retryButtonKey).toBe(retryButtonKey)
        },
    )

    it('keeps a deposit blocked by an earlier one as not sent, with a retry', async () => {
        mockSwap.quote = QUOTE
        mockDeposit.mockRejectedValueOnce(
            new CardEarlierTransactionPendingError(),
        )
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(result.current.step).toBe('deposit-failed'))
        expect(result.current.noteKey).toBe(
            'peraCard.add_funds.swap_deposit_failed_body',
        )
    })

    it('treats a declined deposit review as a quiet stop, not an error', async () => {
        mockSwap.quote = QUOTE
        mockDeposit.mockRejectedValueOnce(new UserRejectedSigningError())
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(result.current.step).toBe('deposit-failed'))
        expect(mockDepositError).not.toHaveBeenCalled()
    })

    it('offers the deposit again when the USDC has not shown up in time', async () => {
        mockSwap.quote = QUOTE
        mockWaitCredit.mockRejectedValueOnce(new Error('timed out'))
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(result.current.step).toBe('deposit-failed'))
        expect(mockDeposit).not.toHaveBeenCalled()
        expect(mockDepositError).toHaveBeenCalledTimes(1)
    })

    it('refreshes an expired quote and asks for another confirm', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({ kind: 'stale-quote' })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockRefreshQuote).toHaveBeenCalled())
        expect(mockInfoToast).toHaveBeenCalledWith(
            'swap.quote.refreshed_title',
            'swap.quote.refreshed_body',
        )
        expect(result.current.step).toBe('idle')
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    it('says the fees went up when that is why the quote was refused', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({
            kind: 'stale-quote',
            hasHigherFee: true,
        })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockRefreshQuote).toHaveBeenCalled())
        expect(mockInfoToast).toHaveBeenCalledWith(
            'swap.quote.refreshed_title',
            'swap.quote.refreshed_higher_fee_body',
        )
    })

    it('shows the provider fee only when the quote charges one', () => {
        mockSwap.quote = QUOTE
        const { result, rerender } = renderHook(() =>
            useCardConfirmSwapScreen(),
        )
        expect(result.current.providerFeeDisplay).toBeNull()

        const ref = {
            chainId: 'algorand',
            networkId: 'mainnet',
            assetId: 'algo-id',
        }
        mockSwap.quote = {
            ...QUOTE,
            assetIn: { ...QUOTE.assetIn, ref },
            fees: [
                { kind: 'provider', asset: ref, amount: new Decimal('1500') },
            ],
        }
        rerender()
        expect(result.current.providerFeeDisplay).toBe('1500 ALGO')
    })

    it('toasts the error and stays on the screen when the swap fails', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({ kind: 'error', message: 'boom' })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockErrorToast).toHaveBeenCalled())
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    // F1: a submission-phase failure (e.g. the honest unknown-outcome
    // headline) must reach the toast title instead of always rendering the
    // generic "swap failed" copy.
    it('uses the resolved title on the error toast when one is present', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({
            kind: 'error',
            message: 'boom',
            title: 'resolved.title',
        })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockErrorToast).toHaveBeenCalled())
        expect(mockErrorToast).toHaveBeenCalledWith('resolved.title', 'boom')
    })

    it('refreshes balances and returns to the card when part of the swap was sent, so the amount cannot be swapped again', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({
            kind: 'error',
            message: 'boom',
            isPartlySent: true,
        })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockPop).toHaveBeenCalledWith(2))
        expect(mockGoBack).not.toHaveBeenCalled()
        expect(mockInvalidate).toHaveBeenCalledOnce()
        expect(mockErrorToast).toHaveBeenCalledOnce()
    })

    it('falls back to the default title when the outcome carries none', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({ kind: 'error', message: 'boom' })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        act(() => result.current.handleConfirm())

        await waitFor(() => expect(mockErrorToast).toHaveBeenCalled())
        expect(mockErrorToast).toHaveBeenCalledWith(
            'peraCard.add_funds.swap_error_title',
            'boom',
        )
    })

    it('swaps once for two taps, and takes another confirm afterwards', async () => {
        mockSwap.quote = QUOTE
        mockExecuteSwap.mockResolvedValue({ kind: 'error', message: 'no' })
        const { result } = renderHook(() => useCardConfirmSwapScreen())

        await act(async () => {
            result.current.handleConfirm()
            result.current.handleConfirm()
        })

        expect(mockExecuteSwap).toHaveBeenCalledTimes(1)

        await act(async () => result.current.handleConfirm())

        expect(mockExecuteSwap).toHaveBeenCalledTimes(2)
    })

    it.each(CALL_OUTCOMES)(
        'retries the deposit once for two taps, and takes another after one that %s',
        async (_outcome, failure) => {
            mockSwap.quote = QUOTE
            mockDeposit.mockRejectedValueOnce(new Error('first attempt'))
            const { result } = renderHook(() => useCardConfirmSwapScreen())
            act(() => result.current.handleConfirm())
            await waitFor(() =>
                expect(result.current.step).toBe('deposit-failed'),
            )
            const held = holdNextCall(mockDeposit)

            act(() => {
                result.current.handleRetryDeposit()
                result.current.handleRetryDeposit()
                result.current.handleConfirm()
            })

            expect(mockDeposit).toHaveBeenCalledTimes(2)
            expect(mockExecuteSwap).toHaveBeenCalledTimes(1)

            await act(async () => held.settle(failure))
            await act(async () => result.current.handleRetryDeposit())

            expect(mockDeposit).toHaveBeenCalledTimes(3)
        },
    )
})
