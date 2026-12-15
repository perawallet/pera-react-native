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

import { renderHook, act } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useSwapConfirmationActions } from '../useSwapConfirmationActions'
import type { SwapExecutionOutcome } from '../../../hooks/useSwapExecution'
import {
    useEnsureSwapDestination,
    type SwapQuote,
} from '@perawallet/wallet-core-swaps'
import { logger } from '@perawallet/wallet-core-shared'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const makeQuote = (quoteId = 'quote-1'): SwapQuote =>
    ({
        quoteId,
        request: {
            sourceAddress: 'SWAPPER',
            destinationAddress: 'SWAPPER',
            destinationAsset: { ...SCOPE, assetId: '31566704' },
        },
        fees: [],
        assetIn: {
            assetId: '0',
            unitName: 'ALGO',
            verificationTier: 'trusted',
        },
        assetOut: {
            assetId: '31566704',
            unitName: 'USDC',
            verificationTier: 'trusted',
        },
    }) as unknown as SwapQuote

const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }))

vi.mock('@analytics', async importOriginal => ({
    ...(await importOriginal<typeof import('@analytics')>()),
    trackEvent: mockTrackEvent,
}))

const mockResolve = vi.fn()
const mockDismiss = vi.fn()
const mockInfoToast = vi.fn()
const mockExecute =
    vi.fn<
        (
            quote: SwapQuote,
            prepareDestination?: () => Promise<boolean>,
        ) => Promise<SwapExecutionOutcome>
    >()
const mockReset = vi.fn()
const mockSchedule = vi.fn((callback: () => void, _delayMs: number) => {
    callback()
})
const mockFlush = vi.fn()
const mockCancel = vi.fn()
const mockExecutionCancel = vi.fn()

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetResult: () => ({
        resolve: mockResolve,
        dismiss: mockDismiss,
    }),
}))

vi.mock('@hooks/useRunAfterDelay', () => ({
    useRunAfterDelay: () => ({
        schedule: mockSchedule,
        flush: mockFlush,
        cancel: mockCancel,
    }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        infoToast: mockInfoToast,
        errorToast: vi.fn(),
        successToast: vi.fn(),
        showToast: vi.fn(),
    }),
}))

const { mockPlaySuccess } = vi.hoisted(() => ({ mockPlaySuccess: vi.fn() }))

vi.mock('@hooks/useTransactionOutcomeHaptics', () => ({
    useTransactionOutcomeHaptics: () => ({ playSuccess: mockPlaySuccess }),
}))

vi.mock('@hooks/useLanguage')

const mockEnableDestinationChain = vi.fn<(quote: SwapQuote) => Promise<void>>()

vi.mock('../../../hooks/useEnableSwapDestinationChain', () => ({
    useEnableSwapDestinationChain: () => ({
        enableDestinationChain: mockEnableDestinationChain,
    }),
}))

const mockUseSwapExecution = vi.fn()

vi.mock('../../../hooks/useSwapExecution', () => ({
    useSwapExecution: (options: unknown) => {
        mockUseSwapExecution(options)
        return {
            execute: mockExecute,
            cancel: mockExecutionCancel,
            reset: mockReset,
            status: 'idle',
            error: null,
            txIds: [],
        }
    },
}))

describe('useSwapConfirmationActions', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockEnableDestinationChain.mockResolvedValue(undefined)
    })

    it.each([true, false])(
        "passes whether another provider exists (%s) and the payout chain's opt-in to the execution",
        canChooseProvider => {
            const ensureReceivable = vi.fn(async () => true)
            vi.mocked(useEnsureSwapDestination).mockReturnValue({
                ensureReceivable,
            })

            renderHook(() =>
                useSwapConfirmationActions({
                    scope: SCOPE,
                    quote: makeQuote(),
                    canChooseProvider,
                }),
            )

            expect(useEnsureSwapDestination).toHaveBeenCalledWith(SCOPE)
            expect(mockUseSwapExecution).toHaveBeenCalledWith({
                canChooseProvider,
                ensureReceivable,
            })
        },
    )

    it('readies nothing for a same-chain swap', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })
        const quote = makeQuote()

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote,
                canChooseProvider: false,
            }),
        )
        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockExecute).toHaveBeenCalledWith(quote)
        expect(mockEnableDestinationChain).not.toHaveBeenCalled()
    })

    it('readies the destination of a cross-chain swap through execute', async () => {
        const ensureReceivable = vi.fn(async () => true)
        vi.mocked(useEnsureSwapDestination).mockReturnValue({
            ensureReceivable,
        })
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })
        const quote = {
            ...makeQuote(),
            routeKind: 'cross-chain',
        } as SwapQuote

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote,
                canChooseProvider: false,
            }),
        )
        await act(async () => {
            await result.current.handleSlideConfirm()
        })
        const prepareDestination = mockExecute.mock.calls[0][1]
        await prepareDestination?.()

        expect(ensureReceivable).toHaveBeenCalledWith({
            address: 'SWAPPER',
            scope: SCOPE,
            assetId: '31566704',
        })
    })

    it('enables the destination network before readying the destination', async () => {
        const calls: string[] = []
        const ensureReceivable = vi.fn(async () => {
            calls.push('ensure')
            return true
        })
        vi.mocked(useEnsureSwapDestination).mockReturnValue({
            ensureReceivable,
        })
        mockEnableDestinationChain.mockImplementation(async () => {
            calls.push('enable')
        })
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })
        const quote = {
            ...makeQuote(),
            routeKind: 'cross-chain',
        } as SwapQuote

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote,
                canChooseProvider: false,
            }),
        )
        await act(async () => {
            await result.current.handleSlideConfirm()
        })
        await mockExecute.mock.calls[0][1]?.()

        expect(mockEnableDestinationChain).toHaveBeenCalledWith(quote)
        expect(calls).toEqual(['enable', 'ensure'])
    })

    it('does not ready the destination when enabling the network fails', async () => {
        const ensureReceivable = vi.fn(async () => true)
        vi.mocked(useEnsureSwapDestination).mockReturnValue({
            ensureReceivable,
        })
        mockEnableDestinationChain.mockRejectedValue(new Error('derive failed'))
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })
        const quote = {
            ...makeQuote(),
            routeKind: 'cross-chain',
        } as SwapQuote

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote,
                canChooseProvider: false,
            }),
        )
        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        await expect(mockExecute.mock.calls[0][1]?.()).rejects.toThrow(
            'derive failed',
        )
        expect(ensureReceivable).not.toHaveBeenCalled()
    })

    it('enables no network when the sheet closes before the slide', () => {
        const quote = {
            ...makeQuote(),
            routeKind: 'cross-chain',
        } as SwapQuote

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote,
                canChooseProvider: false,
            }),
        )
        act(() => result.current.handleClose())

        expect(mockEnableDestinationChain).not.toHaveBeenCalled()
        expect(mockExecute).not.toHaveBeenCalled()
    })

    it('reports a completed swap with its chain, keeping the existing properties', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-done'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockTrackEvent).toHaveBeenCalledWith(
            'swapscr_assets_completed',
            expect.objectContaining({
                chain_id: 'algorand',
                input_asa_id: '0',
                output_asa_id: '31566704',
            }),
        )
    })

    it('reports a failed swap with its chain, keeping the existing properties', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'error',
            phase: 'submission',
            message: 'Pool drained',
        })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-failed'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockTrackEvent).toHaveBeenCalledWith(
            'swapscr_assets_failed',
            expect.objectContaining({
                chain_id: 'algorand',
                input_asa_id: '0',
                output_asa_id: '31566704',
            }),
        )
    })

    it('resolves with confirm when execute succeeds', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'success',
            isPaidOutLater: false,
        })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-1'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockExecute).toHaveBeenCalledWith(
            expect.objectContaining({ quoteId: 'quote-1' }),
        )
        expect(mockSchedule).toHaveBeenCalled()
        expect(mockResolve).toHaveBeenCalledWith({
            kind: 'confirm',
            isPaidOutLater: false,
        })
        expect(mockPlaySuccess).toHaveBeenCalledTimes(1)
    })

    it('resolves with cancelled when execute reports user rejection', async () => {
        mockExecute.mockResolvedValueOnce({ kind: 'cancelled' })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-2'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockResolve).toHaveBeenCalledWith({ kind: 'cancelled' })
        expect(mockSchedule).not.toHaveBeenCalled()
    })

    it('resolves with error message when execute fails', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'error',
            phase: 'submission',
            message: 'Pool drained',
        })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-3'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockResolve).toHaveBeenCalledWith({
            kind: 'error',
            message: 'Pool drained',
        })
        expect(mockSchedule).not.toHaveBeenCalled()
        expect(mockPlaySuccess).not.toHaveBeenCalled()
    })

    // F1: the submission-phase outcome's resolved title must reach the
    // confirmation result so the form/card toasts can prefer it over their
    // hardcoded default.
    it('forwards an unknown outcome and ignores a late second confirmation', async () => {
        mockExecute.mockResolvedValueOnce({
            kind: 'error',
            phase: 'submission',
            message: 'may have landed',
            title: 'errors.submission.unknown_outcome.title',
        })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-3b'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
            await result.current.handleSlideConfirm()
        })

        expect(mockExecute).toHaveBeenCalledTimes(1)
        expect(mockResolve).toHaveBeenCalledTimes(1)
        expect(mockResolve).toHaveBeenCalledWith({
            kind: 'error',
            message: 'may have landed',
            title: 'errors.submission.unknown_outcome.title',
        })
    })

    it('in-flight guard prevents a second concurrent execute', async () => {
        // Hold the first execute promise open so the second call lands while
        // the first is still in flight.
        let releaseFirst: (value: SwapExecutionOutcome) => void = () => {}
        mockExecute.mockImplementationOnce(
            () =>
                new Promise<SwapExecutionOutcome>(resolve => {
                    releaseFirst = resolve
                }),
        )

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-4'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            void result.current.handleSlideConfirm()
            // Second call must be a no-op while the first is in flight.
            await result.current.handleSlideConfirm()
        })

        expect(mockExecute).toHaveBeenCalledTimes(1)

        await act(async () => {
            releaseFirst({ kind: 'success', isPaidOutLater: false })
        })

        expect(mockResolve).toHaveBeenCalledTimes(1)
        expect(mockResolve).toHaveBeenCalledWith({
            kind: 'confirm',
            isPaidOutLater: false,
        })
    })

    it('resolves with stale-quote when the quote outlived its TTL', async () => {
        mockExecute.mockResolvedValueOnce({ kind: 'stale-quote' })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-8'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockResolve).toHaveBeenCalledWith({ kind: 'stale-quote' })
        expect(mockSchedule).not.toHaveBeenCalled()
    })

    it('shows a verifying-previous toast and resolves without marking the swap failed', async () => {
        mockExecute.mockResolvedValueOnce({ kind: 'verifying-previous' })

        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-9'),
                canChooseProvider: false,
            }),
        )

        await act(async () => {
            await result.current.handleSlideConfirm()
        })

        expect(mockInfoToast).toHaveBeenCalledWith(
            'swap.execution.verifying_previous_title',
            'swap.execution.verifying_previous_body',
        )
        // Not an error: the swap was never signed or broadcast, so the form
        // stays put and the user can retry once the earlier attempt resolves.
        expect(mockResolve).toHaveBeenCalledWith({ kind: 'cancelled' })
        expect(mockSchedule).not.toHaveBeenCalled()
    })

    it('handleClose dismisses when idle', () => {
        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-5'),
                canChooseProvider: false,
            }),
        )

        act(() => {
            result.current.handleClose()
        })

        expect(mockFlush).toHaveBeenCalledTimes(1)
        expect(mockDismiss).toHaveBeenCalledTimes(1)
    })

    it('closes immediately during preparation and ignores the late result', async () => {
        let release: () => void = () => {}
        mockExecutionCancel.mockReturnValueOnce(true)
        mockExecute.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () => resolve({ kind: 'cancelled' })
                }),
        )
        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-6'),
                canChooseProvider: false,
            }),
        )

        let pending: Promise<void> | undefined
        act(() => {
            pending = result.current.handleSlideConfirm()
            result.current.handleClose()
        })

        expect(mockExecutionCancel).toHaveBeenCalledTimes(1)
        expect(mockResolve).toHaveBeenCalledWith({ kind: 'cancelled' })

        await act(async () => {
            release()
            await pending
        })
        expect(mockResolve).toHaveBeenCalledTimes(1)
    })

    it('logs an outcome other than cancelled that lands after the sheet closed', async () => {
        const warn = vi.spyOn(logger, 'warn')
        let release: () => void = () => {}
        mockExecutionCancel.mockReturnValueOnce(true)
        mockExecute.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () =>
                        resolve({ kind: 'success', isPaidOutLater: false })
                }),
        )
        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-7'),
                canChooseProvider: false,
            }),
        )

        let pending: Promise<void> | undefined
        act(() => {
            pending = result.current.handleSlideConfirm()
            result.current.handleClose()
        })
        await act(async () => {
            release()
            await pending
        })

        expect(mockResolve).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledWith(
            'Swap outcome after the sheet closed',
            { kind: 'success' },
        )
    })

    it('keeps the sheet open once an in-flight swap has committed', async () => {
        let release: () => void = () => {}
        mockExecutionCancel.mockReturnValueOnce(false)
        mockExecute.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () => resolve({ kind: 'cancelled' })
                }),
        )
        const { result } = renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-6'),
                canChooseProvider: false,
            }),
        )

        let pending: Promise<void> | undefined
        act(() => {
            pending = result.current.handleSlideConfirm()
            result.current.handleClose()
        })

        expect(mockExecutionCancel).toHaveBeenCalledTimes(1)
        expect(mockResolve).not.toHaveBeenCalled()
        expect(mockFlush).not.toHaveBeenCalled()
        expect(mockDismiss).not.toHaveBeenCalled()

        await act(async () => {
            release()
            await pending
        })
    })

    it('resets execution state on mount', () => {
        renderHook(() =>
            useSwapConfirmationActions({
                scope: SCOPE,
                quote: makeQuote('quote-7'),
                canChooseProvider: false,
            }),
        )

        expect(mockReset).toHaveBeenCalledTimes(1)
    })
})
