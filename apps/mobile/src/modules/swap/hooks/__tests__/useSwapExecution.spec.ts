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

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { renderHook, act } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Decimal } from 'decimal.js'
import type {
    ExecuteSwapResult,
    ExecuteSwapVariables,
    SwapExecutionFailure,
    SwapQuote,
} from '@perawallet/wallet-core-swaps'
import {
    AppError,
    NoConnectionError,
    PeraNetworkError,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { FeeDelegationUnavailableError } from '@perawallet/wallet-core-chain-algorand/fee-delegation'
import {
    SwapDestinationChainError,
    SwapDestinationNotReadyError,
    SwapPartlySentError,
} from '@packages/swaps/src/errors'
import {
    useSwapExecution,
    type SwapExecutionOutcome,
} from '../useSwapExecution'

const mockInvalidateHistory = vi.fn()
const mockRemoteNumbers = vi.hoisted((): Record<string, number> => ({}))
const mockT = vi.fn((key: string) => key)
const mockExecuteSwap = vi.fn()
const mockResetMutation = vi.fn()
const mockCreateQuotes = vi.fn()
const { mockRun, mockConfirmed } = vi.hoisted(() => {
    const mockRun = {
        stopped: vi.fn(),
        pending: vi.fn(),
        completed: vi.fn(),
        failed: vi.fn(),
    }
    return { mockRun, mockConfirmed: vi.fn(() => mockRun) }
})
const mockIsSwapQuoteOrdered = vi.fn((_quoteId: string) => false)

// The pipeline itself (preflights, group plans, signing, submission) is the
// swaps package's `executeSwap`, covered by its own spec. This hook only maps
// its results onto status and localized copy.
vi.mock('@perawallet/wallet-core-swaps', async () => ({
    SwapAccountUnsupportedError: class SwapAccountUnsupportedError extends Error {},
    SwapCosignUnsupportedError: class SwapCosignUnsupportedError extends Error {},
    swapFunnel: { confirmed: mockConfirmed },
    useExecuteSwapMutation: () => ({
        mutateAsync: mockExecuteSwap,
        reset: mockResetMutation,
    }),
    useCreateQuotesMutation: () => ({ mutateAsync: mockCreateQuotes }),
    useSwapHistoryInvalidator: () => ({ invalidate: mockInvalidateHistory }),
    isSwapQuoteOrdered: (quoteId: string) => mockIsSwapQuoteOrdered(quoteId),
    // Pure helpers, imported by path so the factory stays free of the package's
    // hooks and stores.
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/utils/quoteFreshness')
    >('@packages/swaps/src/utils/quoteFreshness')),
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/utils/priceImpact')
    >('@packages/swaps/src/utils/priceImpact')),
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapFees')
    >('@packages/swaps/src/utils/swapFees')),
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/utils/swapPriceImpactThresholds')
    >('@packages/swaps/src/utils/swapPriceImpactThresholds')),
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/utils/routerErrors')
    >('@packages/swaps/src/utils/routerErrors')),
    ...(await vi.importActual<
        typeof import('@packages/swaps/src/execution/failureStep')
    >('@packages/swaps/src/execution/failureStep')),
    ...(await vi.importActual<typeof import('@packages/swaps/src/errors')>(
        '@packages/swaps/src/errors',
    )),
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    useRemoteConfig: () => ({
        getNumberValue: (key: string, fallback: number) =>
            mockRemoteNumbers[key] ?? fallback,
    }),
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    TransportError: class TransportError extends Error {},
    UserRejectedSigningError: class UserRejectedSigningError extends Error {},
    SubmissionError: class SubmissionError extends Error {
        readonly metadata = { retryable: true }
        constructor(
            readonly txIds: string[],
            readonly classification: string,
            readonly nodeError: unknown,
        ) {
            super(`Submission ${classification}`)
        }
    },
}))

vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', () => {
    class MockAlgodError extends Error {
        constructor(
            public readonly code: string,
            public readonly params: Record<string, unknown> = {},
            public readonly originalError?: Error,
        ) {
            super(`[algod:${code}] ${originalError?.message ?? code}`)
            this.name = 'AlgodError'
        }
    }
    return {
        AlgodError: MockAlgodError,
        toAlgodError: (err: unknown) =>
            new MockAlgodError(
                'unknown_node_error',
                { raw: err instanceof Error ? err.message : String(err) },
                err instanceof Error ? err : undefined,
            ),
    }
})

// The real formatter: the global setup stubs it, and the shortfall copy's
// display-unit formatting is under test here.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    nativeAssetFor: (chainId: string) =>
        chainId === 'algorand'
            ? { assetId: '0', unitName: 'ALGO', decimals: 6 }
            : { assetId: 'native', unitName: 'ETH', decimals: 18 },
}))

const { mockTxError, mockTxSuccess } = vi.hoisted(() => ({
    mockTxError: vi.fn(),
    mockTxSuccess: vi.fn(),
}))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => ({ txError: mockTxError, txSuccess: mockTxSuccess }),
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: mockT,
    }),
}))

const makeQuote = (quoteId: string, overrides: Partial<SwapQuote> = {}) =>
    ({
        quoteId,
        provider: 'xo',
        request: {
            sourceAddress: 'SENDER',
            sourceAsset: { chainId: 'algorand' },
        },
        assetIn: { assetId: '0', unitName: 'ALGO' },
        assetOut: { assetId: '31566704', unitName: 'USDC' },
        amountOut: new Decimal('1000'),
        minimumAmountOut: new Decimal('990'),
        fees: [],
        fetchedAt: Date.now(),
        expiresAt: null,
        ...overrides,
    }) as unknown as SwapQuote

const feeOf = (kind: 'pera' | 'provider' | 'network', amount: string) => ({
    kind,
    asset: {
        chainId: 'algorand' as const,
        networkId: 'mainnet' as const,
        assetId: '0',
    },
    amount: new Decimal(amount),
    usdValue: null,
})

const resolveWith = (result: ExecuteSwapResult) =>
    mockExecuteSwap.mockResolvedValue(result)

const failWith = (failure: SwapExecutionFailure) =>
    resolveWith({ kind: 'failed', failure })

const executeOnce = async (
    execute: (quote: SwapQuote) => Promise<SwapExecutionOutcome>,
): Promise<Optional<SwapExecutionOutcome>> => {
    let outcome: Optional<SwapExecutionOutcome>
    await act(async () => {
        outcome = await execute(makeQuote('quote-1'))
    })
    return outcome
}

// Holds the mutation open so a test can inspect the in-flight state.
const holdExecution = () => {
    let release: (result: ExecuteSwapResult) => void = () => {}
    let variables: Optional<ExecuteSwapVariables>
    mockExecuteSwap.mockImplementationOnce(
        (vars: ExecuteSwapVariables) =>
            new Promise<ExecuteSwapResult>(resolve => {
                variables = vars
                release = resolve
            }),
    )
    return {
        release: (result: ExecuteSwapResult) => release(result),
        variables: () => variables,
    }
}

const nodeError = Object.assign(new Error('node'), { code: 'node_error' })

describe('useSwapExecution', () => {
    // Only Date is frozen: two quotes with one id compare equal, and a slow
    // worker can't age a fixture into the re-quote margin mid-file.
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.clearAllMocks()
        delete mockRemoteNumbers.swap_usd_loss_threshold
        mockIsSwapQuoteOrdered.mockReturnValue(false)
        mockCreateQuotes.mockResolvedValue([])
        resolveWith({ kind: 'success', orderId: '1', txIds: ['tx-1'] })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('starts with idle status', () => {
        const { result } = renderHook(() => useSwapExecution())

        expect(result.current.status).toBe('idle')
        expect(result.current.error).toBeNull()
        expect(result.current.txIds).toEqual([])
    })

    describe('refreshing the swap history', () => {
        it('refreshes it after a completed swap', async () => {
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockInvalidateHistory).toHaveBeenCalledTimes(1)
        })

        it('leaves it alone after a failed swap', async () => {
            mockExecuteSwap.mockRejectedValue(new Error('router down'))
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockInvalidateHistory).not.toHaveBeenCalled()
        })

        it('leaves it alone after a swap the user declined', async () => {
            resolveWith({ kind: 'cancelled' } as ExecuteSwapResult)
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockInvalidateHistory).not.toHaveBeenCalled()
        })
    })

    describe('readying the destination first', () => {
        const run = async (
            prepareDestination: () => Promise<boolean>,
            current: {
                execute: ReturnType<typeof useSwapExecution>['execute']
            },
        ) => {
            let outcome: Optional<SwapExecutionOutcome>
            await act(async () => {
                outcome = await current.execute(
                    makeQuote('quote-1'),
                    prepareDestination,
                )
            })
            return outcome
        }

        it('runs the swap once the destination is ready', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => true, result.current)

            expect(mockExecuteSwap).toHaveBeenCalledOnce()
            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        })

        it('creates no order when the user declines', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => false, result.current)

            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(outcome).toEqual({ kind: 'cancelled' })
            expect(result.current.status).toBe('idle')
        })

        it('waits for destination preparation before closing a cancelled swap', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => {
                expect(result.current.cancel()).toBe(false)
                return true
            }, result.current)

            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(outcome).toEqual({ kind: 'cancelled' })
        })

        it('logs a preparation error that lands after cancel and ends cancelled', async () => {
            const warn = vi.spyOn(logger, 'warn')
            const thrown = new Error('opt-in unknown')
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => {
                result.current.cancel()
                throw thrown
            }, result.current)

            expect(outcome).toEqual({ kind: 'cancelled' })
            expect(warn).toHaveBeenCalledWith(
                'Swap destination preparation failed after cancel',
                expect.objectContaining({ error: thrown }),
            )
        })

        it('fails in the prepare phase when it throws, with no order', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => {
                throw new Error('attestation missing')
            }, result.current)

            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(outcome).toMatchObject({ kind: 'error', phase: 'prepare' })
            expect(result.current.status).toBe('error')
        })

        it('names the network in the prepare error when it cannot be enabled', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => {
                throw new SwapDestinationChainError('ethereum')
            }, result.current)

            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(outcome).toMatchObject({
                kind: 'error',
                phase: 'prepare',
                message: 'swap.execution.enable_network_failed_body',
            })
        })

        it('names a fee sponsor outage in the prepare error', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(async () => {
                throw new FeeDelegationUnavailableError()
            }, result.current)

            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(outcome).toMatchObject({
                kind: 'error',
                phase: 'prepare',
                title: 'errors.fee_delegation.unavailable.title',
                message: 'errors.fee_delegation.unavailable.body',
            })
        })

        it.each([
            [
                'a sponsor refusal',
                new PeraNetworkError('client', { status: 400 }),
            ],
            [
                'a sponsor outage',
                new PeraNetworkError('server', { status: 503 }),
            ],
        ])(
            'never blames the swap provider for %s while readying it',
            async (_label, error) => {
                const { result } = renderHook(() => useSwapExecution())

                const outcome = await run(async () => {
                    throw error
                }, result.current)

                expect(mockExecuteSwap).not.toHaveBeenCalled()
                expect(outcome).toMatchObject({
                    kind: 'error',
                    phase: 'prepare',
                    title: 'swap.execution.failed_title.prepare',
                })
                expect(outcome).not.toMatchObject({
                    message: expect.stringMatching(/provider/),
                })
            },
        )
    })

    describe('an opt-in the order asks for', () => {
        const prepareFailure = (error: unknown): ExecuteSwapResult => ({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'prepare-failed', error },
        })

        it('hands the opt-in to the swap', async () => {
            const ensureReceivable = vi.fn(async () => true)
            const { result } = renderHook(() =>
                useSwapExecution({ ensureReceivable }),
            )
            mockExecuteSwap.mockImplementationOnce(
                async (vars: ExecuteSwapVariables) => {
                    await vars.ensureReceivable?.({
                        address: 'RECEIVER',
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                        assetId: '31566704',
                    })
                    return { kind: 'success', orderId: '1', txIds: [] }
                },
            )

            const outcome = await executeOnce(result.current.execute)

            expect(ensureReceivable).toHaveBeenCalledWith({
                address: 'RECEIVER',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                assetId: '31566704',
            })
            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        })

        it('keeps the sheet open while the opt-in runs', async () => {
            let canCloseDuringOptIn: Optional<boolean>
            const { result } = renderHook(() =>
                useSwapExecution({
                    ensureReceivable: async () => {
                        canCloseDuringOptIn = result.current.cancel()
                        return true
                    },
                }),
            )
            mockExecuteSwap.mockImplementationOnce(
                async (vars: ExecuteSwapVariables) => {
                    await vars.ensureReceivable?.({
                        address: 'RECEIVER',
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                        assetId: '31566704',
                    })
                    return { kind: 'success', orderId: '1', txIds: [] }
                },
            )

            await executeOnce(result.current.execute)

            expect(canCloseDuringOptIn).toBe(false)
        })

        it('shows the opt-in error the destination step shows, never a provider refusal', async () => {
            resolveWith(
                prepareFailure(
                    new SwapDestinationNotReadyError(
                        new FeeDelegationUnavailableError(),
                    ),
                ),
            )
            const { result } = renderHook(() =>
                useSwapExecution({ ensureReceivable: async () => true }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase: 'prepare',
                title: 'errors.fee_delegation.unavailable.title',
                message: 'errors.fee_delegation.unavailable.body',
            })
            expect(result.current.status).toBe('error')
        })

        it('never blames the provider for a sponsor refusal during the opt-in', async () => {
            resolveWith(
                prepareFailure(
                    new SwapDestinationNotReadyError(
                        new PeraNetworkError('client', { status: 400 }),
                    ),
                ),
            )
            const { result } = renderHook(() =>
                useSwapExecution({ ensureReceivable: async () => true }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toMatchObject({
                kind: 'error',
                phase: 'prepare',
                title: 'swap.execution.failed_title.prepare',
            })
            expect(outcome).not.toMatchObject({
                message: expect.stringMatching(/provider/),
            })
        })

        it('ends cancelled, with no error, when the user declines the opt-in', async () => {
            resolveWith(prepareFailure(new SwapDestinationNotReadyError(null)))
            const { result } = renderHook(() =>
                useSwapExecution({ ensureReceivable: async () => true }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({ kind: 'cancelled' })
            expect(result.current.status).toBe('idle')
            expect(result.current.error).toBeNull()
        })
    })

    it('runs the quote with localized signing copy', async () => {
        const { result } = renderHook(() => useSwapExecution())

        await executeOnce(result.current.execute)

        expect(mockExecuteSwap).toHaveBeenCalledWith({
            quote: makeQuote('quote-1'),
            signingSource: {
                name: 'swap.signing.source_name',
                description: 'swap.signing.source_description',
            },
            onProgress: expect.any(Function),
            isCancelled: expect.any(Function),
        })
    })

    it('reports success with the submitted txIds', async () => {
        resolveWith({
            kind: 'success',
            orderId: '1',
            txIds: ['group-1-id', 'group-2-id'],
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(result.current.status).toBe('success')
        expect(result.current.txIds).toEqual(['group-1-id', 'group-2-id'])
    })

    it('tells the caller a broadcast swap has not been seen to land', async () => {
        resolveWith({
            kind: 'success',
            orderId: '1',
            txIds: ['tx-1'],
            isUnconfirmed: true,
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'success',
            isPaidOutLater: false,
            isUnconfirmed: true,
        })
    })

    describe('haptics', () => {
        const failedSubmission = (error: unknown) =>
            failWith({
                phase: 'submission',
                reason: 'submission-failed',
                error,
            })

        it('leaves the success haptic to the UI that shows the result', async () => {
            resolveWith({
                kind: 'success',
                orderId: '1',
                txIds: ['approve-id', 'swap-id'],
            })
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxSuccess).not.toHaveBeenCalled()
            expect(mockTxError).not.toHaveBeenCalled()
        })

        it('plays txError when the node rejected the submission', async () => {
            const { SubmissionError } =
                await import('@perawallet/wallet-core-signing')
            failedSubmission(
                new SubmissionError(['t1'], 'rejected-by-node', nodeError),
            )
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxError).toHaveBeenCalledTimes(1)
        })

        it('stays silent when no node answered, since the swap may still land', async () => {
            const { SubmissionError } =
                await import('@perawallet/wallet-core-signing')
            failedSubmission(
                new SubmissionError(['t1'], 'unknown-outcome', nodeError),
            )
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxError).not.toHaveBeenCalled()
            expect(mockTxSuccess).not.toHaveBeenCalled()
        })

        it('plays txError for a transaction that reverted', async () => {
            failWith({
                phase: 'submission',
                reason: 'reverted',
                error: new Error('reverted'),
            })
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxError).toHaveBeenCalledTimes(1)
        })

        it('plays txError for a submission that never reached the network or timed out', async () => {
            const { TransportError } =
                await import('@perawallet/wallet-core-signing')
            failedSubmission(new TransportError('ledger unreadable'))
            const { result } = renderHook(() => useSwapExecution())
            await executeOnce(result.current.execute)

            failedSubmission(new Error('receipt wait timed out'))
            await executeOnce(result.current.execute)

            expect(mockTxError).toHaveBeenCalledTimes(2)
        })

        it.each<[string, ExecuteSwapResult]>([
            [
                'a signing failure',
                {
                    kind: 'failed',
                    failure: { phase: 'signing', reason: 'signing-failed' },
                },
            ],
            [
                'a prepare failure',
                {
                    kind: 'failed',
                    failure: { phase: 'prepare', reason: 'no-signable-steps' },
                },
            ],
        ])('plays txError with the error shown for %s', async (_, outcome) => {
            resolveWith(outcome)
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxError).toHaveBeenCalledTimes(1)
        })

        it.each<[string, ExecuteSwapResult]>([
            ['a user rejection', { kind: 'user-rejected' }],
            ['a cancel', { kind: 'cancelled' }],
            ['a proposed shared-account swap', { kind: 'pending-cosign' }],
            ['a stale quote', { kind: 'stale-quote' }],
            ['an open earlier attempt', { kind: 'verifying-previous' }],
        ])('plays no transaction haptic for %s', async (_, outcome) => {
            resolveWith(outcome)
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockTxError).not.toHaveBeenCalled()
        })
    })

    describe('what the funnel is told', () => {
        const ended = () =>
            (['stopped', 'pending', 'completed', 'failed'] as const).flatMap(
                name => mockRun[name].mock.calls.map(args => [name, ...args]),
            )
        const run = async (quote = makeQuote('quote-1')) => {
            const { result } = renderHook(() => useSwapExecution())
            await act(async () => {
                await result.current.execute(quote)
            })
        }

        it.each<[string, ExecuteSwapResult, unknown[]]>([
            [
                'a finished swap',
                { kind: 'success', orderId: '1', txIds: [] },
                ['completed'],
            ],
            [
                'a deposit paid out later',
                {
                    kind: 'success',
                    orderId: '1',
                    txIds: [],
                    isPaidOutLater: true,
                },
                ['pending', 'payout'],
            ],
            [
                'a swap whose receipt was not read',
                {
                    kind: 'success',
                    orderId: '1',
                    txIds: [],
                    isUnconfirmed: true,
                },
                ['pending', 'unconfirmed'],
            ],
            ['a proposal', { kind: 'pending-cosign' }, ['pending', 'cosign']],
            ['a rejection', { kind: 'user-rejected' }, ['stopped', 'rejected']],
            ['a cancel', { kind: 'cancelled' }, ['stopped', 'cancelled']],
            [
                'a stale quote',
                { kind: 'stale-quote' },
                ['stopped', 'quote_expired'],
            ],
            [
                'an open earlier attempt',
                { kind: 'verifying-previous' },
                ['stopped', 'left'],
            ],
            [
                'a failure',
                {
                    kind: 'failed',
                    failure: { phase: 'signing', reason: 'signing-failed' },
                },
                ['failed', 'signing', 'signing-failed'],
            ],
        ])('reports %s once', async (_, outcome, expected) => {
            resolveWith(outcome)
            await run()

            expect(mockConfirmed).toHaveBeenCalledTimes(1)
            expect(ended()).toEqual([expected])
        })

        it('reports a sent cross-chain swap as pending, not complete', async () => {
            await run(makeQuote('quote-1', { routeKind: 'cross-chain' }))

            expect(ended()).toEqual([['pending', 'cross_chain']])
        })

        it('reports a submission with no answer as unconfirmed, never failed', async () => {
            const { SubmissionError } =
                await import('@perawallet/wallet-core-signing')
            failWith({
                phase: 'submission',
                reason: 'submission-failed',
                error: new SubmissionError(
                    ['tx'],
                    'unknown-outcome',
                    nodeError,
                ),
            })
            await run()

            expect(ended()).toEqual([['pending', 'unconfirmed']])
        })

        it.each([
            ['preparing', ['failed', 'prepare', 'unknown']],
            ['signing', ['failed', 'signing', 'unknown']],
            ['submitting', ['pending', 'unconfirmed']],
            ['updating-status', ['pending', 'unconfirmed']],
        ] as const)(
            'reports an execution that throws while %s',
            async (phase, expected) => {
                mockExecuteSwap.mockImplementationOnce(
                    async (variables: ExecuteSwapVariables) => {
                        variables.onProgress(phase)
                        throw new Error('broken')
                    },
                )
                await run()

                expect(ended()).toEqual([expected])
            },
        )

        it('reports an approval with no answer as failed: no swap was sent', async () => {
            const { SubmissionError } =
                await import('@perawallet/wallet-core-signing')
            failWith({
                phase: 'submission',
                reason: 'submission-failed',
                step: 'approval',
                error: new SubmissionError(
                    ['tx'],
                    'unknown-outcome',
                    nodeError,
                ),
            })
            await run()

            expect(ended()).toEqual([
                ['failed', 'submission', 'submission-failed'],
            ])
        })

        it.each<[string, () => Promise<boolean>, string[]]>([
            ['declines', async () => false, ['stopped', 'cancelled']],
            [
                'fails',
                async () => {
                    throw new Error('no network')
                },
                ['failed', 'prepare', 'prepare_failed'],
            ],
        ])(
            'reports a destination step that %s',
            async (_, prepareDestination, expected) => {
                const { result } = renderHook(() => useSwapExecution())
                await act(async () => {
                    await result.current.execute(
                        makeQuote('quote-1'),
                        prepareDestination,
                    )
                })

                expect(ended()).toEqual([expected])
            },
        )

        it('reports a quote already ordered as expired', async () => {
            mockIsSwapQuoteOrdered.mockReturnValue(true)
            await run()

            expect(ended()).toEqual([['stopped', 'quote_expired']])
        })
    })

    it('mirrors each in-flight phase into status', async () => {
        const held = holdExecution()
        const { result } = renderHook(() => useSwapExecution())

        let outcomePromise: Optional<Promise<SwapExecutionOutcome>>
        act(() => {
            outcomePromise = result.current.execute(makeQuote('quote-1'))
        })

        for (const phase of [
            'preparing',
            'signing',
            'submitting',
            'updating-status',
        ] as const) {
            act(() => {
                held.variables()?.onProgress(phase)
            })
            expect(result.current.status).toBe(phase)
        }

        await act(async () => {
            held.release({ kind: 'success', orderId: '1', txIds: [] })
            await outcomePromise
        })
        expect(result.current.status).toBe('success')
    })

    it('abandons through cancel(): the execution sees the request and ends idle', async () => {
        const held = holdExecution()
        const { result } = renderHook(() => useSwapExecution())

        let outcomePromise: Optional<Promise<SwapExecutionOutcome>>
        act(() => {
            outcomePromise = result.current.execute(makeQuote('quote-cancel'))
        })
        act(() => {
            held.variables()?.onProgress('preparing')
        })
        expect(held.variables()?.isCancelled()).toBe(false)

        act(() => {
            expect(result.current.cancel()).toBe(true)
        })
        expect(held.variables()?.isCancelled()).toBe(true)

        let outcome: Optional<SwapExecutionOutcome>
        await act(async () => {
            held.release({ kind: 'cancelled' })
            outcome = await outcomePromise
        })

        expect(outcome).toEqual({ kind: 'cancelled' })
        expect(result.current.status).toBe('idle')
        expect(result.current.error).toBeNull()
    })

    it('refuses cancellation as soon as signing starts, before React updates', async () => {
        const held = holdExecution()
        const { result } = renderHook(() => useSwapExecution())

        let pending: Optional<Promise<SwapExecutionOutcome>>
        act(() => {
            pending = result.current.execute(makeQuote('quote-1'))
        })
        expect(result.current.status).toBe('preparing')

        act(() => {
            held.variables()?.onProgress('signing')
            expect(result.current.cancel()).toBe(false)
        })
        expect(held.variables()?.isCancelled()).toBe(false)

        await act(async () => {
            held.release({ kind: 'success', orderId: '1', txIds: [] })
            await pending
        })
    })

    it('clears a previous cancel request on the next execute', async () => {
        const { result } = renderHook(() => useSwapExecution())
        act(() => {
            result.current.cancel()
        })

        await executeOnce(result.current.execute)

        const vars = mockExecuteSwap.mock.calls[0][0] as ExecuteSwapVariables
        expect(vars.isCancelled()).toBe(false)
    })

    it('reports a stale quote as stale-quote and returns to idle', async () => {
        resolveWith({ kind: 'stale-quote' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({ kind: 'stale-quote' })
        expect(result.current.status).toBe('idle')
    })

    it('resolves a quote already ordered as stale-quote without touching the router', async () => {
        mockIsSwapQuoteOrdered.mockImplementation(id => id === 'quote-1')
        const prepareDestination = vi.fn(async () => true)
        const { result } = renderHook(() => useSwapExecution())

        let outcome: Optional<SwapExecutionOutcome>
        await act(async () => {
            outcome = await result.current.execute(
                makeQuote('quote-1'),
                prepareDestination,
            )
        })

        expect(outcome).toEqual({ kind: 'stale-quote' })
        expect(result.current.status).toBe('idle')
        expect(mockExecuteSwap).not.toHaveBeenCalled()
        expect(mockCreateQuotes).not.toHaveBeenCalled()
        expect(prepareDestination).not.toHaveBeenCalled()
    })

    it('reports an open earlier attempt as verifying', async () => {
        resolveWith({ kind: 'verifying-previous' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({ kind: 'verifying-previous' })
        expect(result.current.status).toBe('verifying')
        expect(result.current.error).toBeNull()
    })

    it('reports a proposed shared-account swap as pending-cosign', async () => {
        resolveWith({ kind: 'pending-cosign' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({ kind: 'pending-cosign' })
        expect(result.current.status).toBe('pending-cosign')
    })

    it('refuses a frozen holding with the shared AssetFrozenError copy', async () => {
        failWith({ phase: 'prepare', reason: 'asset-frozen', assetId: '0' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message: 'errors.transaction.asset_frozen.body',
            title: 'swap.execution.failed_title.prepare',
        })
        expect(result.current.status).toBe('error')
        expect(result.current.error).toEqual({
            phase: 'prepare',
            message: 'errors.transaction.asset_frozen.body',
        })
    })

    it("names the shortfall in the chain's native asset, in display units", async () => {
        failWith({
            phase: 'prepare',
            reason: 'insufficient-native-balance',
            chainId: 'algorand',
            shortfall: new Decimal(5000),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message: 'swap.execution.insufficient_native_body',
            title: 'swap.execution.failed_title.prepare',
        })
        // The 5_000 µALGO shortfall reaches the copy in display units.
        expect(mockT).toHaveBeenCalledWith(
            'swap.execution.insufficient_native_body',
            { amount: '0.005', symbol: 'ALGO' },
        )
        expect(result.current.status).toBe('error')
    })

    it("uses the failing chain's own symbol and decimals", async () => {
        failWith({
            phase: 'prepare',
            reason: 'insufficient-native-balance',
            chainId: 'ethereum',
            shortfall: new Decimal('2000000000000000'),
        })
        const { result } = renderHook(() => useSwapExecution())

        await executeOnce(result.current.execute)

        expect(mockT).toHaveBeenCalledWith(
            'swap.execution.insufficient_native_body',
            { amount: '0.002', symbol: 'ETH' },
        )
    })

    it('maps an unrecognized prepare error to the general copy', async () => {
        failWith({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: new Error('Prepare failed'),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        // Never the algod "network rejected" fallback, which would blame the
        // node for a request that never reached it.
        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message: 'errors.general.body',
            title: 'swap.execution.failed_title.prepare',
        })
        expect(result.current.status).toBe('error')
        expect(result.current.error).toEqual({
            phase: 'prepare',
            message: 'errors.general.body',
        })
    })

    it.each([
        ['an uncoded 4xx', new PeraNetworkError('client', { status: 400 })],
        [
            'a declined order',
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'order_rejected',
            }),
        ],
    ])(
        'points %s at another provider when there is one',
        async (_label, error) => {
            failWith({ phase: 'prepare', reason: 'prepare-failed', error })
            const { result } = renderHook(() =>
                useSwapExecution({ canChooseProvider: true }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase: 'prepare',
                message: 'swap.execution.provider_failed_body',
                title: 'swap.execution.failed_title.prepare',
            })
            expect(result.current.error).toEqual({
                phase: 'prepare',
                message: 'swap.execution.provider_failed_body',
            })
        },
    )

    it.each([
        [
            'an uncoded 5xx',
            new PeraNetworkError('server', { status: 502 }),
            'swap.execution.provider_unavailable_body',
        ],
        [
            'a rate-limited upstream',
            new PeraNetworkError('client', {
                status: 429,
                backendCode: 'upstream_rate_limited',
            }),
            'swap.execution.provider_unavailable_body',
        ],
        [
            'an order the balance cannot cover',
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'insufficient_balance',
            }),
            'swap.execution.order_insufficient_balance_body',
        ],
    ])('names what to do about %s', async (_label, error, message) => {
        failWith({ phase: 'prepare', reason: 'prepare-failed', error })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message,
            title: 'swap.execution.failed_title.prepare',
        })
    })

    it('keeps the timeout copy for a prepare that never got an answer', async () => {
        failWith({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: new PeraNetworkError('timeout'),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message: 'errors.network.timeout.body',
            title: 'swap.execution.failed_title.prepare',
        })
    })

    it('maps an offline prepare failure to the no-connection copy', async () => {
        failWith({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: new NoConnectionError(),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome?.kind).toBe('error')
        if (outcome?.kind === 'error') {
            expect(outcome.phase).toBe('prepare')
            expect(outcome.message).toBe('errors.network.no_connection.body')
        }
        expect(result.current.error?.phase).toBe('prepare')
    })

    it('treats user rejection as a cancellation that still records the signing error', async () => {
        resolveWith({ kind: 'user-rejected' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({ kind: 'cancelled' })
        expect(result.current.status).toBe('error')
        expect(result.current.error).toEqual({
            phase: 'signing',
            message: 'swap.execution.user_rejected',
        })
    })

    it('says a signing failure sent nothing, under the failing step', async () => {
        failWith({
            phase: 'signing',
            reason: 'signing-failed',
            step: 'approval',
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'signing',
            message: 'swap.execution.signing_failed_body',
            title: 'swap.execution.failed_title.approval',
        })
        expect(result.current.status).toBe('error')
        expect(result.current.error).toEqual({
            phase: 'signing',
            message: 'swap.execution.signing_failed_body',
        })
    })

    it('names an account that could not be confirmed', async () => {
        failWith({
            phase: 'signing',
            reason: 'device-proof-failed',
            error: new AppError('not confirmed', {
                titleKey: i18nKey('errors.device_proof.title'),
                messageKey: i18nKey('errors.device_proof.body'),
            }),
        })
        const { result } = renderHook(() => useSwapExecution())

        expect(await executeOnce(result.current.execute)).toEqual({
            kind: 'error',
            phase: 'signing',
            message: 'errors.device_proof.body',
            title: 'errors.device_proof.title',
        })
    })

    it('renders a quantum guard through its own i18n key', async () => {
        failWith({
            phase: 'signing',
            reason: 'quantum-blocked',
            translationKey: i18nKey('swap.execution.quantum_fee_unsupported'),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'signing',
            message: 'swap.execution.quantum_fee_unsupported',
            title: 'swap.execution.failed_title.swap',
        })
        expect(result.current.error?.message).toBe(
            'swap.execution.quantum_fee_unsupported',
        )
    })

    it('says part of the swap went through and marks it as not to be retried', async () => {
        failWith({
            phase: 'submission',
            reason: 'partly-sent',
            error: new SwapPartlySentError(['group-1-id']),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'submission',
            title: 'swap.execution.partly_sent_title',
            message: 'swap.execution.partly_sent_body',
            isPartlySent: true,
        })
    })

    it('carries the resolved title for a submission failure', async () => {
        failWith({
            phase: 'submission',
            reason: 'submission-failed',
            error: new Error('Submission failed'),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome?.kind).toBe('error')
        if (outcome?.kind === 'error') {
            expect(outcome.phase).toBe('submission')
            expect(outcome.title).toBe('swap.execution.failed_title.swap')
        }
        expect(result.current.status).toBe('error')
        expect(result.current.error?.phase).toBe('submission')
    })

    it('reports an unverified submission as status-unknown rather than a node rejection', async () => {
        const { SubmissionError } =
            await import('@perawallet/wallet-core-signing')
        failWith({
            phase: 'submission',
            reason: 'submission-failed',
            error: new (SubmissionError as unknown as new (
                txIds: string[],
                classification: string,
                nodeError: unknown,
            ) => Error)(
                ['TXID'],
                'unknown-outcome',
                new Error('network_unavailable'),
            ),
        })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(result.current.error?.message).toBe(
            'errors.submission.unknown_outcome.body',
        )
        if (outcome?.kind === 'error') {
            expect(outcome.title).toBe(
                'errors.submission.unknown_outcome.title',
            )
        }
    })

    it('names the swap step for a reverted swap and the approval step for a reverted approval', async () => {
        const { result } = renderHook(() => useSwapExecution())

        failWith({
            phase: 'submission',
            reason: 'reverted',
            error: new Error('reverted'),
            step: 'approval',
        })
        const approval = await executeOnce(result.current.execute)
        failWith({
            phase: 'submission',
            reason: 'reverted',
            error: new Error('reverted'),
            step: 'swap',
        })
        const swap = await executeOnce(result.current.execute)

        expect(approval).toMatchObject({
            title: 'swap.execution.failed_title.approval',
        })
        expect(swap).toMatchObject({
            title: 'swap.execution.failed_title.swap',
        })
    })

    it('never points a declined order at another provider when the quote had only one', async () => {
        failWith({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: new PeraNetworkError('client', { status: 400 }),
        })
        const { result } = renderHook(() =>
            useSwapExecution({ canChooseProvider: false }),
        )

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toMatchObject({
            message: 'swap.execution.provider_failed_single_body',
        })
    })

    it.each([
        [
            { phase: 'prepare', reason: 'no-signable-steps' } as const,
            true,
            'swap.execution.unsupported_order_body',
        ],
        [
            { phase: 'prepare', reason: 'unsupported-steps' } as const,
            true,
            'swap.execution.unsupported_order_body',
        ],
        [
            { phase: 'prepare', reason: 'quote-mismatch' } as const,
            true,
            'swap.execution.quote_mismatch_body',
        ],
        [
            { phase: 'prepare', reason: 'unsupported-steps' } as const,
            false,
            'swap.execution.unsupported_order_single_body',
        ],
        [
            { phase: 'prepare', reason: 'quote-mismatch' } as const,
            false,
            'swap.execution.quote_mismatch_single_body',
        ],
    ])(
        'maps %o (provider choice: %s) to its message',
        async (failure, canChooseProvider, message) => {
            failWith(failure)
            const { result } = renderHook(() =>
                useSwapExecution({ canChooseProvider }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase: 'prepare',
                message,
                title: 'swap.execution.failed_title.prepare',
            })
            expect(result.current.error).toEqual({ phase: 'prepare', message })
        },
    )

    it.each([
        [
            {
                phase: 'prepare',
                reason: 'simulation-refused',
                isApprovalSent: false,
            },
            true,
            'swap.execution.simulation_refused_body',
            'swap.execution.failed_title.prepare',
        ],
        [
            {
                phase: 'prepare',
                reason: 'simulation-refused',
                isApprovalSent: false,
            },
            false,
            'swap.execution.simulation_refused_single_body',
            'swap.execution.failed_title.prepare',
        ],
        [
            {
                phase: 'prepare',
                reason: 'simulation-refused',
                isApprovalSent: true,
                step: 'swap',
            },
            true,
            'swap.execution.simulation_refused_after_approval_body',
            'swap.execution.failed_title.swap',
        ],
        [
            {
                phase: 'prepare',
                reason: 'simulation-refused',
                isApprovalSent: true,
                step: 'swap',
            },
            false,
            'swap.execution.simulation_refused_after_approval_single_body',
            'swap.execution.failed_title.swap',
        ],
        [
            { phase: 'prepare', reason: 'below-minimum' },
            true,
            'swap.execution.below_minimum_body',
            'swap.execution.failed_title.prepare',
        ],
        [
            { phase: 'prepare', reason: 'below-minimum', step: 'swap' },
            false,
            'swap.execution.below_minimum_after_approval_single_body',
            'swap.execution.failed_title.swap',
        ],
    ] as const)(
        'maps the refused simulation %o (provider choice: %s) to %s',
        async (failure, canChooseProvider, message, title) => {
            failWith(failure)
            const { result } = renderHook(() =>
                useSwapExecution({ canChooseProvider }),
            )

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase: 'prepare',
                message,
                title,
            })
        },
    )

    describe('re-pricing a quote that is about to lapse', () => {
        const nearlyExpired = () =>
            makeQuote('quote-old', { fetchedAt: Date.now() - 50_000 })
        const offer = (quoteId: string, overrides: Partial<SwapQuote> = {}) =>
            makeQuote(quoteId, { fetchedAt: Date.now(), ...overrides })

        const run = async (
            current: {
                execute: ReturnType<typeof useSwapExecution>['execute']
            },
            quote: SwapQuote,
        ) => {
            let outcome: Optional<SwapExecutionOutcome>
            await act(async () => {
                outcome = await current.execute(quote)
            })
            return outcome
        }

        it("runs the same provider's fresh offer when its floor holds", async () => {
            const fresh = offer('quote-new')
            mockCreateQuotes.mockResolvedValue([fresh])
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(result.current, nearlyExpired())

            expect(mockCreateQuotes).toHaveBeenCalledWith(
                nearlyExpired().request,
            )
            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({ quote: fresh }),
            )
            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        })

        it('does not re-quote a quote with life left', async () => {
            const { result } = renderHook(() => useSwapExecution())

            await run(
                result.current,
                makeQuote('quote-1', { fetchedAt: Date.now() - 30_000 }),
            )

            expect(mockCreateQuotes).not.toHaveBeenCalled()
            expect(mockExecuteSwap).toHaveBeenCalledOnce()
        })

        it('asks for a fresh confirm when the new floor is below the confirmed one', async () => {
            mockCreateQuotes.mockResolvedValue([
                offer('quote-new', {
                    amountOut: new Decimal('1100'),
                    minimumAmountOut: new Decimal('980'),
                }),
            ])
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(result.current, nearlyExpired())

            expect(outcome).toStrictEqual({ kind: 'stale-quote' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(result.current.status).toBe('idle')
        })

        it.each(['pera', 'provider'] as const)(
            'asks for a fresh confirm when the %s fee went up',
            async kind => {
                mockCreateQuotes.mockResolvedValue([
                    offer('quote-new', { fees: [feeOf(kind, '1')] }),
                ])
                const { result } = renderHook(() => useSwapExecution())

                const outcome = await run(result.current, nearlyExpired())

                expect(outcome).toStrictEqual({
                    kind: 'stale-quote',
                    hasHigherFee: true,
                })
                expect(mockExecuteSwap).not.toHaveBeenCalled()
                expect(mockRun.stopped).toHaveBeenCalledWith('quote_expired')
                expect(result.current.status).toBe('idle')
            },
        )

        it('runs a fresh offer whose network fee alone went up', async () => {
            const fresh = offer('quote-new', {
                fees: [feeOf('network', '9000')],
            })
            mockCreateQuotes.mockResolvedValue([fresh])
            const { result } = renderHook(() => useSwapExecution())

            await run(result.current, nearlyExpired())

            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({ quote: fresh }),
            )
        })

        it("doesn't ask over another provider's higher fee", async () => {
            const fresh = offer('quote-new')
            mockCreateQuotes.mockResolvedValue([
                offer('quote-other', {
                    provider: 'tinyman',
                    fees: [feeOf('provider', '1')],
                }),
                fresh,
            ])
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(result.current, nearlyExpired())

            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({ quote: fresh }),
            )
        })

        it('runs the higher fee once the user confirms it, without asking again', async () => {
            const dearer = offer('quote-new', { fees: [feeOf('pera', '1')] })
            mockCreateQuotes.mockResolvedValue([dearer])
            const { result } = renderHook(() => useSwapExecution())
            await run(result.current, nearlyExpired())
            mockCreateQuotes.mockClear()

            const outcome = await run(result.current, dearer)

            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
            expect(mockCreateQuotes).not.toHaveBeenCalled()
            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({ quote: dearer }),
            )
        })

        it('asks for a fresh confirm when the re-quote fails', async () => {
            mockCreateQuotes.mockRejectedValue(new Error('offline'))
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await run(result.current, nearlyExpired())

            expect(outcome).toEqual({ kind: 'stale-quote' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
        })

        it('abandons the swap when the sheet closes during the re-quote', async () => {
            const { result } = renderHook(() => useSwapExecution())
            mockCreateQuotes.mockImplementation(async () => {
                result.current.cancel()
                return [offer('quote-new')]
            })

            const outcome = await run(result.current, nearlyExpired())

            expect(outcome).toEqual({ kind: 'cancelled' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
            expect(result.current.status).toBe('idle')
        })
    })

    describe('a re-quote whose price impact the user has not confirmed', () => {
        const quoteWith = (
            quoteId: string,
            priceImpact: string | null,
            overrides: Partial<SwapQuote> = {},
        ) =>
            makeQuote(quoteId, {
                priceImpact:
                    priceImpact === null ? null : new Decimal(priceImpact),
                ...overrides,
            })
        const lapsing = { fetchedAt: Date.now() - 50_000 }

        const executeQuote = async (quote: SwapQuote) => {
            const { result } = renderHook(() => useSwapExecution())
            let outcome: Optional<SwapExecutionOutcome>
            await act(async () => {
                outcome = await result.current.execute(quote)
            })
            return outcome
        }

        it.each([
            ['a normal impact that turned very high', '1', '6'],
            ['a normal impact that turned unknown', '1', null],
            ['a confirmed impact that got worse', '6', '8'],
            ['a confirmed figure that turned unknown', '6', null],
        ])('asks again for %s', async (_, confirmed, refreshed) => {
            mockCreateQuotes.mockResolvedValue([
                quoteWith('quote-new', refreshed),
            ])

            const outcome = await executeQuote(
                quoteWith('quote-old', confirmed, lapsing),
            )

            expect(outcome).toEqual({ kind: 'stale-quote' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
        })

        it.each([
            ['a normal impact', '1', '2'],
            ['a better very high impact', '8', '6'],
            ['an impact still unknown', null, null],
        ])('runs on %s', async (_, confirmed, refreshed) => {
            resolveWith({ kind: 'success', orderId: '1', txIds: ['TX'] })
            mockCreateQuotes.mockResolvedValue([
                quoteWith('quote-new', refreshed),
            ])

            await executeQuote(quoteWith('quote-old', confirmed, lapsing))

            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({
                    quote: expect.objectContaining({ quoteId: 'quote-new' }),
                }),
            )
        })

        const losing = (percent: number) => ({
            amountInUsdValue: '100',
            amountOutUsdValue: String(100 - percent),
        })

        it.each([
            ['a small USD loss that turned large', 1, 6],
            ['a confirmed USD loss that got worse', 6, 8],
        ])('asks again for %s', async (_, confirmed, refreshed) => {
            mockCreateQuotes.mockResolvedValue([
                quoteWith('quote-new', null, losing(refreshed)),
            ])

            const outcome = await executeQuote(
                quoteWith('quote-old', null, {
                    ...lapsing,
                    ...losing(confirmed),
                }),
            )

            expect(outcome).toEqual({ kind: 'stale-quote' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
        })

        it('runs on a USD loss a raised remote limit allows', async () => {
            mockRemoteNumbers.swap_usd_loss_threshold = 8
            resolveWith({ kind: 'success', orderId: '1', txIds: ['TX'] })
            mockCreateQuotes.mockResolvedValue([
                quoteWith('quote-new', null, losing(6)),
            ])

            await executeQuote(
                quoteWith('quote-old', null, { ...lapsing, ...losing(1) }),
            )

            expect(mockExecuteSwap).toHaveBeenCalledWith(
                expect.objectContaining({
                    quote: expect.objectContaining({ quoteId: 'quote-new' }),
                }),
            )
        })

        it('asks again for a USD loss past a lowered remote limit', async () => {
            mockRemoteNumbers.swap_usd_loss_threshold = 3
            mockCreateQuotes.mockResolvedValue([
                quoteWith('quote-new', null, losing(4)),
            ])

            const outcome = await executeQuote(
                quoteWith('quote-old', null, { ...lapsing, ...losing(1) }),
            )

            expect(outcome).toEqual({ kind: 'stale-quote' })
            expect(mockExecuteSwap).not.toHaveBeenCalled()
        })

        it('does not spend the sent approval on a worse impact', async () => {
            resolveWith({ kind: 'stale-quote', approvalTxId: '0xapproval' })
            mockCreateQuotes.mockResolvedValue([quoteWith('quote-new', '9')])

            const outcome = await executeQuote(quoteWith('quote-1', '6'))

            expect(outcome).toEqual({
                kind: 'stale-quote',
                isApprovalSent: true,
            })
            expect(mockExecuteSwap).toHaveBeenCalledTimes(1)
        })
    })

    describe('a quote that goes stale while its approval lands', () => {
        const offer = (quoteId: string, overrides: Partial<SwapQuote> = {}) =>
            makeQuote(quoteId, { fetchedAt: Date.now(), ...overrides })

        const staleAfterApproval = async (
            vars: ExecuteSwapVariables,
        ): Promise<ExecuteSwapResult> => {
            vars.onProgress('submitting')
            return { kind: 'stale-quote', approvalTxId: '0xapproval' }
        }

        const runsOf = () =>
            mockExecuteSwap.mock.calls.map(
                ([vars]) => vars as ExecuteSwapVariables,
            )

        beforeEach(() => {
            mockCreateQuotes.mockResolvedValue([offer('quote-new')])
            mockExecuteSwap.mockImplementationOnce(staleAfterApproval)
        })

        it('runs the refreshed quote on the approval already sent', async () => {
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
            expect(
                runsOf().map(({ quote, approvalTxId }) => [
                    quote.quoteId,
                    approvalTxId,
                ]),
            ).toEqual([
                ['quote-1', undefined],
                ['quote-new', '0xapproval'],
            ])
            expect(mockConfirmed).toHaveBeenCalledOnce()
            expect(mockRun.completed).toHaveBeenCalledOnce()
            expect(mockRun.stopped).not.toHaveBeenCalled()
        })

        it('tells the funnel how the quote that ran last ended', async () => {
            mockCreateQuotes.mockResolvedValue([
                offer('quote-new', { routeKind: 'cross-chain' }),
            ])
            const { result } = renderHook(() => useSwapExecution())

            await executeOnce(result.current.execute)

            expect(mockRun.pending).toHaveBeenCalledWith('cross_chain')
        })

        it('asks for a fresh confirm when the new floor is below the confirmed one', async () => {
            mockCreateQuotes.mockResolvedValue([
                offer('quote-new', { minimumAmountOut: new Decimal('980') }),
            ])
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'stale-quote',
                isApprovalSent: true,
            })
            expect(mockExecuteSwap).toHaveBeenCalledOnce()
            expect(mockRun.stopped).toHaveBeenCalledWith('quote_expired')
            expect(result.current.status).toBe('idle')
        })

        it('asks for a fresh confirm when a fee went up', async () => {
            mockCreateQuotes.mockResolvedValue([
                offer('quote-new', { fees: [feeOf('provider', '1')] }),
            ])
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toStrictEqual({
                kind: 'stale-quote',
                isApprovalSent: true,
                hasHigherFee: true,
            })
            expect(mockExecuteSwap).toHaveBeenCalledOnce()
            expect(result.current.status).toBe('idle')
        })

        it('holds the refreshed floor to the confirmed quote, not an earlier refresh', async () => {
            mockCreateQuotes.mockResolvedValueOnce([
                offer('quote-raised', { minimumAmountOut: new Decimal('995') }),
            ])
            mockCreateQuotes.mockResolvedValueOnce([
                offer('quote-new', { minimumAmountOut: new Decimal('992') }),
            ])
            const { result } = renderHook(() => useSwapExecution())

            await act(async () => {
                await result.current.execute(
                    makeQuote('quote-1', { fetchedAt: Date.now() - 50_000 }),
                )
            })

            expect(runsOf().map(({ quote }) => quote.quoteId)).toEqual([
                'quote-raised',
                'quote-new',
            ])
        })

        it('asks the user after one refresh, however often the quote goes stale', async () => {
            mockExecuteSwap.mockImplementationOnce(async () => ({
                kind: 'stale-quote',
            }))
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'stale-quote',
                isApprovalSent: true,
            })
            expect(mockExecuteSwap).toHaveBeenCalledTimes(2)
            expect(mockCreateQuotes).toHaveBeenCalledOnce()
        })

        it('asks for a fresh confirm when the re-quote fails', async () => {
            mockCreateQuotes.mockRejectedValue(new Error('offline'))
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'stale-quote',
                isApprovalSent: true,
            })
            expect(mockExecuteSwap).toHaveBeenCalledOnce()
        })

        it('lets the sheet close during the re-quote, running nothing more', async () => {
            const { result } = renderHook(() => useSwapExecution())
            let canClose: Optional<boolean>
            mockCreateQuotes.mockImplementation(async () => {
                canClose = result.current.cancel()
                return [offer('quote-new')]
            })

            const outcome = await executeOnce(result.current.execute)

            expect(canClose).toBe(true)
            expect(outcome).toEqual({ kind: 'cancelled' })
            expect(mockExecuteSwap).toHaveBeenCalledOnce()
            expect(mockRun.stopped).toHaveBeenCalledWith('cancelled')
            expect(result.current.status).toBe('idle')
        })

        it('reads a throw before the second run submits as a failure to prepare', async () => {
            mockExecuteSwap.mockRejectedValueOnce(new Error('decode failed'))
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase: 'prepare',
                message: 'errors.general.body',
                title: 'swap.execution.failed_title.prepare',
            })
            expect(mockRun.pending).not.toHaveBeenCalled()
        })

        it.each([
            ['quote-mismatch', true, 'swap.execution.provider_failed_body'],
            [
                'quote-mismatch',
                false,
                'swap.execution.provider_failed_single_body',
            ],
            ['unsupported-steps', true, 'swap.execution.provider_failed_body'],
            ['no-signable-steps', true, 'swap.execution.provider_failed_body'],
        ] as const)(
            'never says nothing was signed for %s (provider choice: %s)',
            async (reason, canChooseProvider, message) => {
                mockExecuteSwap.mockImplementationOnce(async () => ({
                    kind: 'failed',
                    failure: { phase: 'prepare', reason },
                }))
                const { result } = renderHook(() =>
                    useSwapExecution({ canChooseProvider }),
                )

                const outcome = await executeOnce(result.current.execute)

                expect(outcome).toMatchObject({ kind: 'error', message })
            },
        )
    })

    it('leaves a stale quote with no approval to the caller', async () => {
        resolveWith({ kind: 'stale-quote' })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toStrictEqual({ kind: 'stale-quote' })
        expect(mockCreateQuotes).not.toHaveBeenCalled()
    })

    it('leaves a swap signed before it went stale to a fresh confirm', async () => {
        resolveWith({ kind: 'stale-quote', isApprovalSent: true })
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toStrictEqual({
            kind: 'stale-quote',
            isApprovalSent: true,
        })
        expect(mockCreateQuotes).not.toHaveBeenCalled()
        expect(mockExecuteSwap).toHaveBeenCalledOnce()
    })

    it('clears the previous error when a new execution starts', async () => {
        failWith({ phase: 'signing', reason: 'signing-failed' })
        const { result } = renderHook(() => useSwapExecution())
        await executeOnce(result.current.execute)
        expect(result.current.error).not.toBeNull()

        const held = holdExecution()
        let outcomePromise: Optional<Promise<SwapExecutionOutcome>>
        act(() => {
            outcomePromise = result.current.execute(makeQuote('quote-2'))
        })

        expect(result.current.error).toBeNull()

        await act(async () => {
            held.release({ kind: 'success', orderId: '1', txIds: [] })
            await outcomePromise
        })
    })

    it('exits preparation with a visible error when execution throws', async () => {
        const warn = vi.spyOn(logger, 'warn')
        const thrown = new Error('decode failed')
        mockExecuteSwap.mockImplementationOnce(
            async (vars: ExecuteSwapVariables) => {
                vars.onProgress('preparing')
                throw thrown
            },
        )
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(warn).toHaveBeenCalledWith(
            'Swap execution stopped with an error',
            expect.objectContaining({ phase: 'prepare', error: thrown }),
        )

        expect(outcome).toEqual({
            kind: 'error',
            phase: 'prepare',
            message: 'errors.general.body',
            title: 'swap.execution.failed_title.prepare',
        })
        expect(result.current.status).toBe('error')
        expect(result.current.error).toEqual({
            phase: 'prepare',
            message: 'errors.general.body',
        })
    })

    it.each([
        ['submitting', 'submission'],
        ['updating-status', 'status-update'],
    ] as const)(
        'keeps the swap outcome uncertain when execution throws during %s',
        async (progress, phase) => {
            mockExecuteSwap.mockImplementationOnce(
                async (vars: ExecuteSwapVariables) => {
                    vars.onProgress(progress)
                    throw new Error('execution interrupted')
                },
            )
            const { result } = renderHook(() => useSwapExecution())

            const outcome = await executeOnce(result.current.execute)

            expect(outcome).toEqual({
                kind: 'error',
                phase,
                message: 'errors.submission.unknown_outcome.body',
                title: 'errors.submission.unknown_outcome.title',
            })
            expect(result.current.status).toBe('error')
        },
    )

    it('reports a swap the account cannot run as an error, not a rejection', async () => {
        const { SwapAccountUnsupportedError } =
            await import('@perawallet/wallet-core-swaps')
        mockExecuteSwap.mockRejectedValueOnce(new SwapAccountUnsupportedError())
        const { result } = renderHook(() => useSwapExecution())

        const outcome = await executeOnce(result.current.execute)

        expect(outcome).toEqual(
            expect.objectContaining({
                kind: 'error',
                phase: 'prepare',
                title: 'swap.execution.failed_title.prepare',
            }),
        )
        expect(result.current.status).toBe('error')
        expect(mockTxError).toHaveBeenCalledTimes(1)
    })

    it('resets state', async () => {
        failWith({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: new Error('fail'),
        })
        const { result } = renderHook(() => useSwapExecution())
        await executeOnce(result.current.execute)
        expect(result.current.status).toBe('error')

        act(() => {
            result.current.reset()
        })

        expect(result.current.status).toBe('idle')
        expect(result.current.error).toBeNull()
        expect(result.current.txIds).toEqual([])
        expect(mockResetMutation).toHaveBeenCalled()
    })
})
