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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import type {
    ChainScope,
    SignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import type { TransactionSignRequest } from '@perawallet/wallet-core-signing'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type {
    ExecuteSwapResult,
    SwapOrder,
    SwapQuote,
    SwapSignTransactionsStep,
} from '@perawallet/wallet-core-swaps'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import {
    executeAlgorandSwap,
    type AlgorandSwapExecutionContext,
} from '../executeSwap'
import { requestSwapProposal } from '../swapExecutionHelpers'
import {
    multisigAccount as multisigFixture,
    watchAccount,
} from '../../__tests__/algorandAccounts'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import type {
    PeraSignedTransaction,
    PeraTransaction,
} from '../../blockchain/models/algosdk-shapes'
import '../../__tests__/registerAlgorandAccounts'

const mockAddSignRequest = vi.fn()
const mockSubmitAndAutoRefreshScope = vi.fn()
const mockSubmitAndAutoRefreshOptions = vi.fn()
const mockAccountInformation = vi.fn()
const mockDecodeTransaction = vi.fn()
const mockDecodeSignedTransaction = vi.fn()
const mockEncodeSignedTransactions = vi.fn()
const mockSendRawTransaction = vi.fn()
const mockCreateOrder = vi.fn()
const mockReportOrder = vi.fn()
const mockRegisterHandoff = vi.fn()
const mockOnOrderSubmitting = vi.fn()
const mockOnOrderRejected = vi.fn()
const mockOnProgress = vi.fn()
const mockIsMultisigAccount = vi.fn()
const mockGetHoldingRestriction = vi.fn()
// Hoisted so they're initialized before the (hoisted) mock factories run.
const {
    mockValidate,
    mockComputeShortfall,
    mockGetOpenSubmissionAttempts,
    mockSimulateReceived,
    MockSubmissionError,
    MockDeviceProofError,
} = vi.hoisted(() => ({
    MockDeviceProofError: class extends Error {},
    mockValidate: vi.fn(),
    mockComputeShortfall: vi.fn(),
    mockGetOpenSubmissionAttempts: vi.fn(),
    mockSimulateReceived: vi.fn(),
    MockSubmissionError: class extends Error {
        constructor(readonly classification: string) {
            super(classification)
        }
    },
}))

// Re-implements the few lines of the broadcaster's `submitAndAutoRefresh` this
// flow relies on instead of importing the signing package, whose store graph
// this narrow mock can't satisfy.
vi.mock('@perawallet/wallet-core-signing', () => ({
    SubmissionError: MockSubmissionError,
    DeviceProofError: MockDeviceProofError,
    getOpenSubmissionAttempts: mockGetOpenSubmissionAttempts,
    STALE_OPEN_ATTEMPT_MS: 60 * 60 * 1000,
    submitAndAutoRefresh: async (
        scope: ChainScope,
        signedTxns: SignedTransaction[],
        options?: unknown,
    ): Promise<string[]> => {
        mockSubmitAndAutoRefreshScope(scope)
        mockSubmitAndAutoRefreshOptions(options)
        const response = (await mockSendRawTransaction(signedTxns)) as {
            txid?: string | string[]
        }
        const ids: string[] = []
        if (typeof response?.txid === 'string') {
            ids.push(response.txid)
        } else if (Array.isArray(response?.txid)) {
            ids.push(...response.txid)
        }
        if (ids.length === 0) {
            ids.push(...signedTxns.map(signedTxn => signedTxn.id))
        }
        return ids
    },
}))

vi.mock('../../blockchain', () => ({
    // Minimal mapping so the pre-sign quote validation has displayable txns;
    // the validator itself is mocked (`mockValidate`), so the shape is inert.
    mapToDisplayableTransaction: (tx: {
        sender?: { toString?: () => string }
    }) => ({ ...tx, sender: tx?.sender?.toString?.() ?? 'SENDER' }),
    compactSignedResults: (signed: unknown[]) =>
        signed.filter(tx => tx !== null),
}))

// The validator and shortfall math are controllable collaborators here; their
// real behaviour is covered by their own specs.
vi.mock('../validateSwapGroupAgainstQuote', () => ({
    validateSwapGroupAgainstQuote: mockValidate,
}))
vi.mock('../simulateSwapReceived', () => ({
    simulateSwapReceived: mockSimulateReceived,
}))
vi.mock('../computeSwapAlgoShortfall', () => ({
    computeSwapAlgoShortfall: mockComputeShortfall,
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    isMultisigAccount: (account: unknown) => mockIsMultisigAccount(account),
    getHoldingRestriction: (...args: unknown[]) =>
        mockGetHoldingRestriction(...args),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    decodeFromBase64: (b64: string) =>
        new Uint8Array(Buffer.from(b64, 'base64')),
    encodeToBase64: (bytes: Uint8Array) =>
        Buffer.from(bytes).toString('base64'),
    generateOrderedUniqueId: () => 'mock-id',
    logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    },
}))

const SIGNING_SOURCE = {
    name: 'swap.signing.source_name',
    description: 'swap.signing.source_description',
}

const makeContext = (
    isQuantumSwapEnabled = false,
): AlgorandSwapExecutionContext => ({
    scope: { chainId: 'algorand', networkId: 'mainnet' },
    network: 'mainnet',
    algorandClient: {
        client: {
            algod: {
                sendRawTransaction: mockSendRawTransaction,
                accountInformation: (address: string) => ({
                    do: () => mockAccountInformation(address),
                }),
            },
        },
    } as unknown as AlgorandSwapExecutionContext['algorandClient'],
    assetMbr: 100_000n,
    isQuantumSwapEnabled,
    deviceId: 'device-1',
    addSignRequest: mockAddSignRequest,
    decodeTransaction: mockDecodeTransaction,
    decodeSignedTransaction: mockDecodeSignedTransaction,
    encodeSignedTransactions: mockEncodeSignedTransactions,
    createOrder: mockCreateOrder,
    reportOrder: mockReportOrder,
    registerHandoff: mockRegisterHandoff,
    onOrderSubmitting: mockOnOrderSubmitting,
    onOrderRejected: mockOnOrderRejected,
})

type RunOptions = {
    account?: Nullable<WalletAccount>
    // Defaults to `account` — the "not rekeyed" case where the resolved
    // signer IS the selected account.
    signer?: Nullable<WalletAccount>
    isQuantumSwapEnabled?: boolean
    isCancelled?: () => boolean
}

const run = (
    quote: SwapQuote,
    {
        account = null,
        signer = account,
        isQuantumSwapEnabled = false,
        isCancelled = () => false,
    }: RunOptions = {},
): Promise<ExecuteSwapResult> =>
    executeAlgorandSwap(
        {
            quote,
            account,
            signer,
            signingSource: SIGNING_SOURCE,
            onProgress: mockOnProgress,
            isCancelled,
        },
        makeContext(isQuantumSwapEnabled),
    )

const SCOPE = { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' } as const

const signStep = (
    transactions: string[],
    presignedTransactions: Nullable<Nullable<string>[]> = null,
    scope: SwapSignTransactionsStep['scope'] = SCOPE,
): SwapSignTransactionsStep => ({
    kind: 'sign-transactions',
    scope,
    purpose: 'swap',
    transactions,
    presignedTransactions,
    feeDelegation: null,
})

const makeOrder = (overrides: Partial<SwapOrder> = {}): SwapOrder => ({
    orderId: '12345',
    status: 'pending',
    expiresAt: null,
    // base64 for 'txn1', 'txn2'
    steps: [signStep(['dHhuMQ==', 'dHhuMg=='])],
    ...overrides,
})

const cancelledReport = (orderId = '12345') => ({
    orderId,
    report: { status: 'cancelled' },
})

const makeQuote = (quoteId: string): SwapQuote =>
    ({
        quoteId,
        request: {
            sourceAsset: { ...SCOPE, assetId: '0' },
            destinationAsset: { ...SCOPE, assetId: '999' },
            sourceAmount: new Decimal(1_000_000),
            sourceAddress: 'SWAPPER',
            destinationAddress: 'SWAPPER',
            slippage: null,
        },
        assetIn: { assetId: '0', ref: { ...SCOPE, assetId: '0' } },
        assetOut: { assetId: '999', ref: { ...SCOPE, assetId: '999' } },
        fees: [],
        expiresAt: null,
        // Freshly stamped: the confirm-time freshness guard refuses
        // unstamped or expired quotes before prepare.
        fetchedAt: Date.now(),
    }) as unknown as SwapQuote

const senderAccount = watchAccount('SENDER_ADDR')

const quantumAccount: WalletAccount = {
    id: 'quantum-account-1',
    custody: { kind: 'local', seed: 'quantum' },
    chains: {
        [ALGORAND_CHAIN_ID]: {
            address: 'QUANTUM_ADDR',
            keyPairId: 'quantum-keypair-1',
        },
    },
}

// A standard account rekeyed to a quantum auth account: its seed stays algo25,
// but the resolved signer for it is the quantum account above — the exact case
// `isQuantumAccount(account)` alone would miss.
const standardAccountRekeyedToQuantum: WalletAccount = {
    id: 'standard-account-1',
    custody: { kind: 'local', seed: null },
    chains: {
        [ALGORAND_CHAIN_ID]: {
            address: 'STANDARD_ADDR',
            keyPairId: 'standard-keypair-1',
        },
    },
    rekeyAddress: 'QUANTUM_ADDR',
}

const makeSignedTxn = (id: string): PeraSignedTransaction =>
    ({
        txn: { txID: () => id, sender: { toString: () => 'BACKEND' } },
        sig: new Uint8Array([1]),
    }) as unknown as PeraSignedTransaction

// What the pipeline hands a chain-neutral request's `approve`.
const makeSigned = (id: string): SignedTransaction => ({
    scope: { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' },
    id,
    bytes: new Uint8Array([1]),
})

const autoApproveWith = (signed: Nullable<SignedTransaction>[]) => {
    mockAddSignRequest.mockImplementation((request: TransactionSignRequest) => {
        // Defer to the next microtask to mimic real pipeline behavior.
        void Promise.resolve().then(() => request.approve?.(signed))
    })
}

const autoReject = () => {
    mockAddSignRequest.mockImplementation((request: TransactionSignRequest) => {
        void Promise.resolve().then(() => request.reject?.())
    })
}

const autoError = (err: Error) => {
    mockAddSignRequest.mockImplementation((request: TransactionSignRequest) => {
        void Promise.resolve().then(() => request.error?.(err))
    })
}

// Answers per asset, like the real `getHoldingRestriction`. A test asserting a frozen
// side therefore fails if the flow never asked about that side.
const freezeHoldings = (...frozenIds: string[]) =>
    mockGetHoldingRestriction.mockImplementation(
        ({ assetId }: { assetId: string }) =>
            Promise.resolve(
                frozenIds.includes(assetId) ? 'transferBlocked' : null,
            ),
    )

const lastProgress = () => mockOnProgress.mock.calls.at(-1)?.[0]

describe('executeAlgorandSwap', () => {
    beforeEach(() => {
        vi.clearAllMocks()

        mockDecodeTransaction.mockImplementation(
            () =>
                ({
                    sender: {
                        toString: () => 'SENDER',
                        publicKey: new Uint8Array(),
                    },
                    txID: () => 'mock-tx-id',
                }) as unknown as PeraTransaction,
        )
        autoApproveWith([makeSigned('tx-id-1'), makeSigned('tx-id-2')])
        mockEncodeSignedTransactions.mockReturnValue([
            new Uint8Array([10, 20]),
            new Uint8Array([30, 40]),
        ])
        mockSendRawTransaction.mockResolvedValue({ txid: 'submitted-tx-id' })
        mockCreateOrder.mockResolvedValue(makeOrder())
        // No open ledger row for this sender — the retry guard passes.
        mockGetOpenSubmissionAttempts.mockResolvedValue([])
        mockReportOrder.mockResolvedValue({ status: 'in_progress' })
        mockIsMultisigAccount.mockReturnValue(false)
        freezeHoldings()
        // A healthy, funded account — the balance preflight passes.
        mockAccountInformation.mockResolvedValue({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [],
        })
        mockComputeShortfall.mockReturnValue(null)
    })

    it('announces the order before broadcasting, and not at all when nothing is signed', async () => {
        await run(makeQuote('quote-123'))

        expect(mockOnOrderSubmitting).toHaveBeenCalledWith('12345')
        expect(mockOnOrderSubmitting.mock.invocationCallOrder[0]).toBeLessThan(
            mockSendRawTransaction.mock.invocationCallOrder[0],
        )

        mockOnOrderSubmitting.mockClear()
        mockValidate.mockImplementationOnce(() => {
            throw new Error('refused')
        })
        await run(makeQuote('quote-124'))

        expect(mockOnOrderSubmitting).not.toHaveBeenCalled()
    })

    it('executes full flow: order → pipeline sign → submit → order report', async () => {
        const result = await run(makeQuote('quote-123'))

        expect(result).toEqual({
            kind: 'success',
            orderId: '12345',
            txIds: ['submitted-tx-id'],
        })
        expect(mockOnProgress.mock.calls.map(([p]) => p)).toEqual([
            'preparing',
            'signing',
            'submitting',
            'updating-status',
        ])
        expect(mockCreateOrder).toHaveBeenCalledWith('quote-123')

        expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
        const request = mockAddSignRequest.mock
            .calls[0][0] as TransactionSignRequest
        expect(request.type).toBe('transactions')
        expect(request.transport).toBe('callback')
        // Swap renders its own review and success UI, so its `sourceType`
        // must stay `'local'` (outside `INTERACTIVE_SOURCES`) to skip the
        // standard review/completion sheets.
        expect(request.sourceType).toBe('local')
        expect(request).not.toHaveProperty('chainId')
        expect(request.txs[0].scope).toEqual({
            chainId: 'algorand',
            networkId: 'mainnet',
        })
        expect(request.sourceMetadata).toEqual(SIGNING_SOURCE)
        expect(request.txs).toHaveLength(2)
        // The signing-machine analyzer recomputes the group hash over
        // `groupContext`, so it must cover every slot of the prepare result.
        expect(request.chainData?.algorand?.groupContext).toHaveLength(2)

        expect(mockSendRawTransaction).toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith({
            orderId: '12345',
            report: {
                status: 'sent',
                transactions: [
                    {
                        scope: SCOPE,
                        txHash: 'submitted-tx-id',
                        purpose: 'swap',
                    },
                ],
            },
        })
    })

    it('re-quotes when the router has forgotten or spent the quote', async () => {
        for (const backendCode of ['quote_not_found', 'quote_already_used']) {
            mockCreateOrder.mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 409, backendCode }),
            )

            const result = await run(makeQuote('quote-gone'))

            expect(result).toEqual({ kind: 'stale-quote' })
        }
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).not.toHaveBeenCalled()
    })

    it('refuses an order with a step on another chain, cancelling it unsigned', async () => {
        mockCreateOrder.mockResolvedValue(
            makeOrder({
                steps: [
                    signStep(['dHhuMQ==']),
                    signStep(['0xabc'], null, {
                        chainId: 'ethereum',
                        networkId: 'mainnet',
                    }),
                ],
            }),
        )

        const result = await run(makeQuote('quote-cross-chain'))

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'unsupported-steps' },
        })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('merges pre-signed and user-signed txns in original order within a group', async () => {
        mockCreateOrder.mockResolvedValue(
            makeOrder({
                steps: [
                    signStep(
                        ['cHJlMQ==', 'dHhuMg==', 'cHJlMg=='],
                        ['cHJlMQ==', null, 'cHJlMg=='],
                    ),
                ],
            }),
        )

        const preSigned1 = makeSignedTxn('pre-1')
        const preSigned2 = makeSignedTxn('pre-2')
        const userSigned = makeSigned('user-1')

        mockDecodeSignedTransaction
            .mockReturnValueOnce(preSigned1)
            .mockReturnValueOnce(preSigned2)

        autoApproveWith([userSigned])

        const result = await run(makeQuote('quote-mixed'))

        expect(result.kind).toBe('success')

        const request = mockAddSignRequest.mock
            .calls[0][0] as TransactionSignRequest
        expect(request.txs).toHaveLength(1)
        // groupContext must cover ALL 3 slots so the analyzer recomputes the
        // right group hash; without it every mixed-group swap fails with
        // `blockchain_error`.
        expect(request.chainData?.algorand?.groupContext).toHaveLength(3)

        expect(mockSendRawTransaction).toHaveBeenCalledTimes(1)
        const submitted = mockSendRawTransaction.mock
            .calls[0][0] as SignedTransaction[]
        expect(submitted.map(signed => signed.id)).toEqual([
            'pre-1',
            'user-1',
            'pre-2',
        ])
        expect(submitted[1]).toBe(userSigned)
    })

    it('submits multiple groups independently and aggregates txIds', async () => {
        mockCreateOrder.mockResolvedValue(
            makeOrder({
                // 'g1', 'g2'
                steps: [signStep(['ZzE=']), signStep(['ZzI='])],
            }),
        )

        const signedA = makeSigned('a')
        const signedB = makeSigned('b')
        autoApproveWith([signedA, signedB])

        mockSendRawTransaction
            .mockResolvedValueOnce({ txid: 'group-1-id' })
            .mockResolvedValueOnce({ txid: 'group-2-id' })

        const result = await run(makeQuote('quote-multi'))

        expect(result).toEqual({
            kind: 'success',
            orderId: '12345',
            txIds: ['group-1-id', 'group-2-id'],
        })
        expect(mockSendRawTransaction).toHaveBeenCalledTimes(2)
        // Group order is submission order: each group goes out on its own.
        expect(mockSendRawTransaction.mock.calls).toEqual([
            [[signedA]],
            [[signedB]],
        ])
    })

    it('handles fully pre-signed groups without invoking the pipeline', async () => {
        mockCreateOrder.mockResolvedValue(
            makeOrder({
                // 'signed'
                steps: [signStep(['c2lnbmVk'], ['c2lnbmVk'])],
            }),
        )

        mockDecodeSignedTransaction.mockReturnValue(makeSignedTxn('pre-signed'))

        const result = await run(makeQuote('quote-presigned'))

        expect(result.kind).toBe('success')
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockDecodeSignedTransaction).toHaveBeenCalled()
        expect(mockSendRawTransaction).toHaveBeenCalled()
    })

    it('refuses a stale quote before prepare and reports stale-quote', async () => {
        const staleQuote = {
            ...makeQuote('quote-stale'),
            // Well past SWAP_QUOTE_TTL_MS — e.g. the confirm sheet sat
            // behind an offline gap between quote and slide.
            fetchedAt: Date.now() - 10 * 60 * 1000,
        }

        const result = await run(staleQuote)

        expect(result).toEqual({ kind: 'stale-quote' })
        expect(mockCreateOrder).not.toHaveBeenCalled()
        expect(mockOnProgress).not.toHaveBeenCalled()
    })

    // makeQuote trades assetIn '0' for assetOut '999'.
    it('refuses a frozen input asset before prepare', async () => {
        freezeHoldings('0')

        const result = await run(makeQuote('quote-frozen'), {
            account: senderAccount,
        })

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'asset-frozen', assetId: '0' },
        })
        expect(mockCreateOrder).not.toHaveBeenCalled()
    })

    it('refuses a frozen OUTPUT asset — a frozen holding cannot receive either', async () => {
        freezeHoldings('999')

        const result = await run(makeQuote('quote-frozen-out'), {
            account: senderAccount,
        })

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'prepare',
                reason: 'asset-frozen',
                assetId: '999',
            },
        })
        expect(mockCreateOrder).not.toHaveBeenCalled()
    })

    it('reads holdings at execute time rather than from a balances subscription', async () => {
        await run(makeQuote('quote-reads-db'), { account: senderAccount })

        const asked = mockGetHoldingRestriction.mock.calls.map(
            ([args]) => (args as { assetId: string }).assetId,
        )
        expect(asked).toEqual(['0', '999'])
        expect(mockGetHoldingRestriction).toHaveBeenCalledWith({
            accountAddress: 'SENDER_ADDR',
            assetId: '0',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
        })
    })

    it('refuses to broadcast while an open swap attempt exists', async () => {
        mockCreateOrder.mockResolvedValue(makeOrder({ orderId: 'SWAP1' }))
        mockGetOpenSubmissionAttempts.mockResolvedValue([{}])

        const result = await run(makeQuote('quote-guard'))

        expect(result).toEqual({ kind: 'verifying-previous' })
        // Age-bounded: a row the reconciler can never settle must not block
        // every future swap for this sender.
        expect(mockGetOpenSubmissionAttempts).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            sender: 'SWAPPER',
            flows: ['swap', 'cosign'],
            unevaluatableBefore: expect.any(Number),
        })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockSendRawTransaction).not.toHaveBeenCalled()
        expect(mockSubmitAndAutoRefreshOptions).not.toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport('SWAP1'))
    })

    it('proceeds once the previous attempt resolved', async () => {
        mockCreateOrder.mockResolvedValue(makeOrder({ orderId: 'SWAP1' }))
        mockGetOpenSubmissionAttempts.mockResolvedValue([])

        const result = await run(makeQuote('quote-clear'))

        expect(result.kind).toBe('success')
        expect(mockSubmitAndAutoRefreshScope).toHaveBeenCalledWith({
            chainId: 'algorand',
            networkId: 'mainnet',
        })
        expect(mockSubmitAndAutoRefreshOptions).toHaveBeenCalledWith({
            flow: 'swap',
            intentKey: { kind: 'swap', swapId: 'SWAP1' },
            sender: 'SWAPPER',
        })
        expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
        expect(mockSendRawTransaction).toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalled()
    })

    it('refuses a re-quoted retry whose swapId no longer matches the open row', async () => {
        // A refused retry goes stale, the form re-quotes, and prepare returns
        // a NEW swap_id — why the guard is sender-wide rather than keyed on
        // the swapId.
        mockCreateOrder.mockResolvedValue(makeOrder({ orderId: 'SWAP2' }))
        mockGetOpenSubmissionAttempts.mockResolvedValue([
            { intentKey: { kind: 'swap', swapId: 'SWAP1' } },
        ])

        const result = await run(makeQuote('quote-requoted'))

        expect(result).toEqual({ kind: 'verifying-previous' })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockSendRawTransaction).not.toHaveBeenCalled()
    })

    it('fails closed when the guard lookup itself errors', async () => {
        mockCreateOrder.mockResolvedValue(makeOrder({ orderId: 'SWAP1' }))
        mockGetOpenSubmissionAttempts.mockRejectedValue(new Error('db closed'))

        const result = await run(makeQuote('quote-db-error'))

        expect(result).toEqual({ kind: 'verifying-previous' })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockSendRawTransaction).not.toHaveBeenCalled()
    })

    it('keys the guard on the selected account over the quote swapper', async () => {
        await run(makeQuote('quote-sender'), { account: senderAccount })

        expect(mockGetOpenSubmissionAttempts).toHaveBeenCalledWith(
            expect.objectContaining({ sender: 'SENDER_ADDR' }),
        )
        expect(mockSubmitAndAutoRefreshOptions).toHaveBeenCalledWith(
            expect.objectContaining({ sender: 'SENDER_ADDR' }),
        )
    })

    it('abandons a cancelled execution after prepare settles, before signing', async () => {
        let releasePrepare: (value: unknown) => void = () => {}
        mockCreateOrder.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releasePrepare = resolve
                }),
        )
        let isCancelled = false

        const resultPromise = run(makeQuote('quote-cancel'), {
            isCancelled: () => isCancelled,
        })
        await vi.waitFor(() => expect(mockCreateOrder).toHaveBeenCalled())

        // The user closes the sheet while prepare is still in flight; when the
        // response lands, nothing may proceed to the signing pipeline.
        isCancelled = true
        releasePrepare(makeOrder())

        expect(await resultPromise).toEqual({ kind: 'cancelled' })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('abandons a cancelled execution during the earlier-attempt lookup', async () => {
        let releaseLookup: () => void = () => {}
        mockGetOpenSubmissionAttempts.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseLookup = () => resolve([])
                }),
        )
        let isCancelled = false
        const resultPromise = run(makeQuote('quote-cancel-lookup'), {
            isCancelled: () => isCancelled,
        })
        await vi.waitFor(() =>
            expect(mockGetOpenSubmissionAttempts).toHaveBeenCalled(),
        )

        isCancelled = true
        releaseLookup()

        expect(await resultPromise).toEqual({ kind: 'cancelled' })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('reports a prepare rejection with its error for the display layer', async () => {
        const prepareError = new Error('Prepare failed')
        mockCreateOrder.mockRejectedValue(prepareError)

        const result = await run(makeQuote('quote-789'))

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'prepare',
                reason: 'prepare-failed',
                error: prepareError,
            },
        })
        // No swap exists yet, so there is nothing to report to the backend.
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).not.toHaveBeenCalled()
    })

    it('refuses a swap the account cannot fund before prepare, naming the shortfall', async () => {
        mockComputeShortfall.mockReturnValue(new Decimal(5000))

        const result = await run(makeQuote('quote-short'), {
            account: senderAccount,
        })

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'prepare',
                reason: 'insufficient-native-balance',
                chainId: 'algorand',
                shortfall: new Decimal(5000),
            },
        })
        expect(mockCreateOrder).not.toHaveBeenCalled()
        expect(mockReportOrder).not.toHaveBeenCalled()
    })

    it('feeds fresh chain state to the shortfall check and reserves the opt-in MBR when the receive asset is not held', async () => {
        mockAccountInformation.mockResolvedValue({
            amount: 700_000n,
            minBalance: 200_000n,
            assets: [{ assetId: 123n }],
        })

        await run(makeQuote('quote-optin-mbr'), { account: senderAccount })

        expect(mockAccountInformation).toHaveBeenCalledWith('SENDER_ADDR')
        const input = mockComputeShortfall.mock.calls[0][0] as {
            algoBalance: Decimal
            minBalance: Decimal
            optInMbr?: Decimal
        }
        expect(input.algoBalance.toString()).toBe('700000')
        expect(input.minBalance.toString()).toBe('200000')
        // assetOut '999' is not among the holdings, so the prepared group
        // will opt in and raise the MBR by the configured asset MBR.
        expect(input.optInMbr?.toString()).toBe('100000')
    })

    it('skips the opt-in reserve when the account already holds the receive asset', async () => {
        mockAccountInformation.mockResolvedValue({
            amount: 700_000n,
            minBalance: 200_000n,
            assets: [{ assetId: 999n }],
        })

        await run(makeQuote('quote-opted-in'), { account: senderAccount })

        const input = mockComputeShortfall.mock.calls[0][0] as {
            optInMbr?: Decimal
        }
        expect(input.optInMbr).toBeUndefined()
    })

    it('leaves an output paid out on another chain out of the holding checks', async () => {
        const ETH = { chainId: 'ethereum', networkId: 'mainnet' } as const
        const quote = {
            ...makeQuote('quote-cross-chain'),
            routeKind: 'cross-chain',
            assetOut: { assetId: '0', ref: { ...ETH, assetId: '0' } },
        } as unknown as SwapQuote
        mockAccountInformation.mockResolvedValue({
            amount: 700_000n,
            minBalance: 200_000n,
            assets: [],
        })

        await run(quote, { account: senderAccount })

        expect(
            mockGetHoldingRestriction.mock.calls.map(
                ([args]) => (args as { assetId: string }).assetId,
            ),
        ).toEqual(['0'])
        const input = mockComputeShortfall.mock.calls[0][0] as {
            optInMbr?: Decimal
        }
        expect(input.optInMbr).toBeUndefined()
    })

    it('skips the opt-in reserve when the receive asset is ALGO', async () => {
        const quote = {
            ...makeQuote('quote-to-algo'),
            assetIn: { assetId: '999', ref: { ...SCOPE, assetId: '999' } },
            assetOut: { assetId: '0', ref: { ...SCOPE, assetId: '0' } },
        } as unknown as SwapQuote

        await run(quote, { account: senderAccount })

        const input = mockComputeShortfall.mock.calls[0][0] as {
            optInMbr?: Decimal
        }
        expect(input.optInMbr).toBeUndefined()
    })

    it('abandons a cancelled execution while the balance preflight is in flight', async () => {
        let releaseAccountInfo: (value: unknown) => void = () => {}
        mockAccountInformation.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseAccountInfo = resolve
                }),
        )
        let isCancelled = false

        const resultPromise = run(makeQuote('quote-cancel-preflight'), {
            account: senderAccount,
            isCancelled: () => isCancelled,
        })
        // The frozen-holdings check awaits before the preflight; wait until
        // the lookup is actually in flight before cancelling.
        await vi.waitFor(() =>
            expect(mockAccountInformation).toHaveBeenCalled(),
        )

        isCancelled = true
        releaseAccountInfo({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [],
        })

        expect(await resultPromise).toEqual({ kind: 'cancelled' })
        expect(mockCreateOrder).not.toHaveBeenCalled()
        expect(mockAddSignRequest).not.toHaveBeenCalled()
    })

    it('reports preparing while the balance preflight runs', async () => {
        // `isCancellable` in the confirmation sheet is `status === 'preparing'`;
        // under 'idle' closing the sheet would dismiss instead of cancelling,
        // leaving the execution running headless.
        let releaseAccountInfo: (value: unknown) => void = () => {}
        mockAccountInformation.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    releaseAccountInfo = resolve
                }),
        )

        const resultPromise = run(makeQuote('quote-preflight-status'), {
            account: senderAccount,
        })
        await vi.waitFor(() =>
            expect(mockAccountInformation).toHaveBeenCalled(),
        )

        expect(lastProgress()).toBe('preparing')

        releaseAccountInfo({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [],
        })
        await resultPromise
    })

    it('proceeds to prepare when the balance lookup fails (the check is advisory)', async () => {
        mockAccountInformation.mockRejectedValue(new Error('node hiccup'))

        const result = await run(makeQuote('quote-preflight-down'), {
            account: senderAccount,
        })

        expect(result.kind).toBe('success')
        expect(mockComputeShortfall).not.toHaveBeenCalled()
        expect(mockCreateOrder).toHaveBeenCalled()
    })

    it('cancels the order when the user rejects signing', async () => {
        autoReject()

        const result = await run(makeQuote('quote-reject'))

        expect(result).toEqual({ kind: 'user-rejected' })
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('classifies an on-device Ledger reject arriving via the error callback as a cancellation', async () => {
        // Defense-in-depth: a device reject leaking through `error` instead of
        // `reject` is still the user's own cancellation.
        const deviceReject = new Error(
            'Operation was rejected on the Ledger device',
        )
        deviceReject.name = 'LedgerUserRejectedError'
        autoError(deviceReject)

        const result = await run(makeQuote('quote-device-reject'))

        expect(result).toEqual({ kind: 'user-rejected' })
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('cancels the order when the pipeline errors before broadcast', async () => {
        autoError(new Error('Pipeline boom'))

        const result = await run(makeQuote('quote-pipeline-error'))

        // The pipeline's raw text is not carried: it goes to the log only.
        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'signing', reason: 'signing-failed' },
        })
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('rejects a quantum swap on the backend fee contract, not on the signing layer', async () => {
        // A swap group interleaves backend PRE-SIGNED transactions with the
        // user's; raising the quantum fee forces a `grp` recompute that would
        // invalidate signatures the device can't recreate. The guard must fire
        // BEFORE the signing pipeline is ever invoked.
        const result = await run(makeQuote('quote-quantum'), {
            account: quantumAccount,
        })

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'signing',
                reason: 'quantum-blocked',
                translationKey: 'swap.execution.quantum_fee_unsupported',
            },
        })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        // Nothing was signed, so the order is cancelled.
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    it('rejects a swap for a standard account rekeyed to a quantum auth account', async () => {
        // The selected account is nominally 'algo25'; the guard must key off
        // the resolved EFFECTIVE signer, which here is quantum.
        const result = await run(makeQuote('quote-rekeyed-quantum'), {
            account: standardAccountRekeyedToQuantum,
            signer: quantumAccount,
        })

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'signing',
                reason: 'quantum-blocked',
                translationKey: 'swap.execution.quantum_fee_unsupported',
            },
        })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
    })

    it('signs and submits for a quantum signer when the quantum-swap flag is on', async () => {
        // With `enable_quantum_swap` on, the backend prices the PQ fee
        // surcharge into the prepared groups, so the fee guard steps aside.
        const result = await run(makeQuote('quote-quantum-enabled'), {
            account: quantumAccount,
            isQuantumSwapEnabled: true,
        })

        expect(result.kind).toBe('success')
        expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
        expect(mockReportOrder).not.toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ status: 'failed' }),
            }),
        )
    })

    it('signs and submits for a rekeyed-to-quantum sender when the quantum-swap flag is on', async () => {
        const result = await run(makeQuote('quote-rekeyed-quantum-enabled'), {
            account: standardAccountRekeyedToQuantum,
            signer: quantumAccount,
            isQuantumSwapEnabled: true,
        })

        expect(result.kind).toBe('success')
        expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
    })

    it('swaps successfully for a standard account that is NOT rekeyed', async () => {
        const standardAccount: WalletAccount = {
            id: 'standard-account-2',
            custody: { kind: 'local', seed: null },
            chains: {
                [ALGORAND_CHAIN_ID]: {
                    address: 'STANDARD_ADDR_2',
                    keyPairId: 'standard-keypair-2',
                },
            },
        }

        const result = await run(makeQuote('quote-standard-not-rekeyed'), {
            account: standardAccount,
        })

        expect(result.kind).toBe('success')
        expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
    })

    it('guards the shared-account propose path for quantum proposers', async () => {
        // Without this guard `createMultisigStrategy`'s `extractSignatures`
        // would resolve `null` for a quantum result and the proposer would
        // POST an empty signature. Defence in depth: quantum accounts are
        // excluded from multisig elsewhere.
        await expect(
            requestSwapProposal(
                mockAddSignRequest,
                quantumAccount,
                { name: 'swap', description: 'swap' },
                [],
                [],
                vi.fn(),
            ),
        ).rejects.toMatchObject({
            name: 'QuantumSwapBlockedError',
            translationKey: 'swap.execution.quantum_multisig_unsupported',
        })

        expect(mockAddSignRequest).not.toHaveBeenCalled()
    })

    it('drops null slots before resolving', async () => {
        autoApproveWith([makeSigned('tx-id-1'), null, makeSigned('tx-id-2')])

        const result = await run(makeQuote('quote-null-slot'))

        expect(result.kind).toBe('success')
        const submitted = mockSendRawTransaction.mock
            .calls[0][0] as SignedTransaction[]
        expect(submitted).toHaveLength(2)
    })

    it('reports a submission failure with its error, leaving the order to the router', async () => {
        const submitError = new Error('Submission failed')
        mockSendRawTransaction.mockRejectedValue(submitError)

        const result = await run(makeQuote('quote-submit-fail'))

        expect(result).toEqual({
            kind: 'failed',
            failure: {
                phase: 'submission',
                reason: 'submission-failed',
                error: submitError,
            },
        })
        // A group may already be on chain: the router settles it from there.
        expect(mockReportOrder).not.toHaveBeenCalled()
    })

    describe('when a later group fails', () => {
        const pay = (amount: bigint) => ({ paymentTransaction: { amount } })
        const axfer = (amount: bigint, assetId = 999n) => ({
            assetTransferTransaction: { amount, assetId },
        })
        const refused = new MockSubmissionError('rejected-by-node')

        const runGroups = (first: object, second: object, peraFee = 8_500) => {
            mockCreateOrder.mockResolvedValue(
                makeOrder({ steps: [signStep(['ZzE=']), signStep(['ZzI='])] }),
            )
            autoApproveWith([makeSigned('a'), makeSigned('b')])
            for (const tx of [first, second]) {
                mockDecodeTransaction.mockReturnValueOnce({
                    sender: { toString: () => 'SWAPPER' },
                    ...tx,
                })
            }
            mockSendRawTransaction
                .mockReset()
                .mockResolvedValueOnce({ txid: 'group-1-id' })
                .mockRejectedValueOnce(refused)
            return run({
                ...makeQuote('quote-partial'),
                fees: [
                    {
                        kind: 'pera',
                        asset: { ...SCOPE, assetId: '0' },
                        amount: new Decimal(peraFee),
                        usdValue: null,
                    },
                ],
            })
        }

        it.each([
            ['another part of the swap', pay(500_000n), pay(500_000n)],
            ['the swap after its fee was paid', pay(8_500n), pay(1_000_000n)],
            ['a call that is not the fee', pay(1_000_000n), {}],
            [
                'a payment in another asset than the fee',
                pay(1_000_000n),
                axfer(1n),
            ],
        ])(
            'says the order was partly sent when it was %s',
            async (_, first, second) => {
                const result = await runGroups(first, second)

                expect(result).toMatchObject({
                    kind: 'failed',
                    failure: {
                        phase: 'submission',
                        reason: 'partly-sent',
                        error: { txIds: ['group-1-id'] },
                    },
                })
                expect(mockReportOrder).not.toHaveBeenCalled()
                expect(mockOnOrderRejected).not.toHaveBeenCalled()
            },
        )

        it('succeeds when only the Pera fee was left to send', async () => {
            const result = await runGroups(pay(1_000_000n), pay(8_500n))

            expect(result).toEqual({
                kind: 'success',
                orderId: '12345',
                txIds: ['group-1-id'],
            })
            expect(mockReportOrder).toHaveBeenCalledWith({
                orderId: '12345',
                report: {
                    status: 'sent',
                    transactions: [
                        { scope: SCOPE, txHash: 'group-1-id', purpose: 'swap' },
                    ],
                },
            })
        })

        it('is a plain failure when the first group moved no funds', async () => {
            const result = await runGroups(axfer(0n), pay(1_000_000n))

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'submission',
                    reason: 'submission-failed',
                    error: refused,
                },
            })
        })
    })

    it('gives up the order when a node refuses the first group', async () => {
        mockSendRawTransaction.mockRejectedValue(
            new MockSubmissionError('rejected-by-node'),
        )

        await run(makeQuote('quote-node-refused'))

        expect(mockOnOrderRejected).toHaveBeenCalledWith('12345')
    })

    it('keeps the order when the submit got no node verdict', async () => {
        mockSendRawTransaction.mockRejectedValue(
            new MockSubmissionError('unknown-outcome'),
        )

        await run(makeQuote('quote-lost-response'))

        expect(mockOnOrderRejected).not.toHaveBeenCalled()
    })

    it('still succeeds if status update fails (non-fatal)', async () => {
        mockReportOrder.mockRejectedValue(new Error('Status update failed'))

        const result = await run(makeQuote('quote-status-fail'))

        expect(result.kind).toBe('success')
    })

    it('swallows a failed failure report', async () => {
        autoError(new Error('Pipeline boom'))
        mockReportOrder.mockRejectedValue(new Error('backend down'))

        const result = await run(makeQuote('quote-report-fail'))

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'signing', reason: 'signing-failed' },
        })
    })

    it('returns an error when no transaction groups are returned', async () => {
        mockCreateOrder.mockResolvedValue(makeOrder({ steps: [] }))

        const result = await run(makeQuote('quote-empty'))

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'no-signable-steps' },
        })
    })

    it('fails closed (no signing) when the prepared group violates the quote', async () => {
        mockValidate.mockImplementationOnce(() => {
            throw new Error('Swap spends more of asset 7 than the quote allows')
        })

        const result = await run(makeQuote('quote-bad'))

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'quote-mismatch' },
        })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
    })

    describe('the minimum received', () => {
        const quote = (minimumAmountOut: number | null = 900): SwapQuote => ({
            ...makeQuote('quote-minimum'),
            minimumAmountOut:
                minimumAmountOut === null
                    ? null
                    : new Decimal(minimumAmountOut),
        })

        it('refuses a swap simulated to pay less, signing nothing', async () => {
            mockSimulateReceived.mockResolvedValue(new Decimal(899))

            const result = await run(quote(), { account: senderAccount })

            expect(result).toEqual({
                kind: 'failed',
                failure: { phase: 'prepare', reason: 'below-minimum' },
            })
            expect(mockAddSignRequest).not.toHaveBeenCalled()
            expect(mockSendRawTransaction).not.toHaveBeenCalled()
            expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
        })

        it('simulates each group of the order on its own', async () => {
            mockCreateOrder.mockResolvedValue(
                makeOrder({
                    steps: [signStep(['ZzE=', 'ZzI=']), signStep(['ZzM='])],
                }),
            )
            mockSimulateReceived.mockResolvedValue(new Decimal(900))

            await run(quote(), { account: senderAccount })

            const [groups] = mockSimulateReceived.mock.calls[0]
            expect(groups.map((group: unknown[]) => group.length)).toEqual([
                2, 1,
            ])
        })

        it.each([
            [
                'pays exactly the minimum',
                () => mockSimulateReceived.mockResolvedValue(new Decimal(900)),
            ],
            [
                'gets no answer',
                () => mockSimulateReceived.mockRejectedValue(new Error('down')),
            ],
        ])('signs when the simulation %s', async (_, arrange) => {
            arrange()

            const result = await run(quote(), { account: senderAccount })

            expect(result.kind).toBe('success')
        })

        it('does not simulate a quote with no minimum', async () => {
            await run(quote(null), { account: senderAccount })

            expect(mockSimulateReceived).not.toHaveBeenCalled()
        })

        it('abandons a swap cancelled while the simulation is in flight', async () => {
            let isCancelled = false
            mockSimulateReceived.mockImplementation(async () => {
                isCancelled = true
                return new Decimal(900)
            })

            const result = await run(quote(), {
                account: senderAccount,
                isCancelled: () => isCancelled,
            })

            expect(result).toEqual({ kind: 'cancelled' })
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })
    })

    describe('shared-account (multisig) swaps', () => {
        const multisigAccount = multisigFixture('JOINT_ADDR', {
            threshold: 2,
            addresses: ['A', 'B'],
        })

        /** Fire the request's onProposed as the propose transport would. */
        const autoPropose = (info: {
            signRequestId: string
            rawTransactionsBase64: string[]
        }) => {
            mockAddSignRequest.mockImplementation(
                (request: TransactionSignRequest) => {
                    void Promise.resolve().then(() =>
                        request.onProposed?.({
                            signRequestId: info.signRequestId,
                            status: 'pending',
                            rawTransactionsBase64: info.rawTransactionsBase64,
                        }),
                    )
                },
            )
        }

        beforeEach(() => {
            mockIsMultisigAccount.mockReturnValue(true)
            autoPropose({
                signRequestId: 'sign-req-1',
                rawTransactionsBase64: ['cmF3MQ==', 'cmF3Mg=='],
            })
        })

        it('proposes a sync sign-request and returns pending-cosign without submitting', async () => {
            const result = await run(makeQuote('quote-msig'), {
                account: multisigAccount,
            })

            expect(result).toEqual({ kind: 'pending-cosign' })
            expect(lastProgress()).toBe('signing')

            const request = mockAddSignRequest.mock
                .calls[0][0] as TransactionSignRequest
            expect(request.transportOptions?.multisig?.proposeMode).toBe('sync')
            expect(request.sourceMetadata).toEqual(SIGNING_SOURCE)
            // Proposer does NOT submit — the cosign resolver does that later.
            expect(mockSendRawTransaction).not.toHaveBeenCalled()
        })

        it('registers a handoff with the backend signRequestId and proposed raw txns', async () => {
            await run(makeQuote('quote-msig'), { account: multisigAccount })

            expect(mockRegisterHandoff).toHaveBeenCalledTimes(1)
            const record = mockRegisterHandoff.mock.calls[0][0]
            expect(record).toMatchObject({
                swapIdStr: '12345',
                signRequestId: 'sign-req-1',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                multisigAddress: 'JOINT_ADDR',
                deviceId: 'device-1',
                msigMetadata: {
                    version: 1,
                    threshold: 2,
                    addresses: ['A', 'B'],
                },
                plan: [
                    {
                        slots: [
                            { kind: 'toSign', flatIndex: 0 },
                            { kind: 'toSign', flatIndex: 1 },
                        ],
                        purpose: 'swap',
                    },
                ],
                expectedRawTransactionsBase64: ['cmF3MQ==', 'cmF3Mg=='],
                registeredAt: expect.any(Number),
            })
        })

        it("stores what each group moves, so a later group's failure can be judged", async () => {
            mockCreateOrder.mockResolvedValue(
                makeOrder({
                    steps: ['ZzE=', 'ZzI=', 'ZzM='].map(tx => signStep([tx])),
                }),
            )
            for (const tx of [
                { assetTransferTransaction: { amount: 0n, assetId: 999n } },
                { paymentTransaction: { amount: 1_000_000n } },
                { paymentTransaction: { amount: 8_500n } },
            ]) {
                mockDecodeTransaction.mockReturnValueOnce({
                    sender: { toString: () => 'SWAPPER' },
                    ...tx,
                })
            }

            await run(
                {
                    ...makeQuote('quote-msig-groups'),
                    fees: [
                        {
                            kind: 'pera',
                            asset: { ...SCOPE, assetId: '0' },
                            amount: new Decimal(8_500),
                            usdValue: null,
                        },
                    ],
                },
                { account: multisigAccount },
            )

            expect(mockRegisterHandoff.mock.calls[0][0].plan).toMatchObject([
                { movesFunds: false, paysOnlyPeraFee: false },
                { movesFunds: true, paysOnlyPeraFee: false },
                { movesFunds: true, paysOnlyPeraFee: true },
            ])
        })

        it('a single-signer account still takes the normal inline submit flow', async () => {
            mockIsMultisigAccount.mockReturnValue(false)
            autoApproveWith([makeSigned('tx-1'), makeSigned('tx-2')])

            const result = await run(makeQuote('quote-single-signer'))

            expect(result.kind).toBe('success')
            expect(mockRegisterHandoff).not.toHaveBeenCalled()
            expect(mockSendRawTransaction).toHaveBeenCalled()
        })

        it('cancels the order when the proposal is rejected', async () => {
            autoReject()

            const result = await run(makeQuote('quote-msig-reject'), {
                account: multisigAccount,
            })

            expect(result).toEqual({ kind: 'user-rejected' })
            expect(mockRegisterHandoff).not.toHaveBeenCalled()
            expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
        })

        it('cancels the order when the proposer is not confirmed, and passes the error on', async () => {
            const error = new MockDeviceProofError('not confirmed')
            autoError(error)

            const result = await run(makeQuote('quote-msig-unproven'), {
                account: multisigAccount,
            })

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'signing',
                    reason: 'device-proof-failed',
                    error,
                },
            })
            expect(mockRegisterHandoff).not.toHaveBeenCalled()
            expect(mockSendRawTransaction).not.toHaveBeenCalled()
            expect(mockReportOrder).toHaveBeenCalledTimes(1)
            expect(mockReportOrder).toHaveBeenCalledWith(cancelledReport())
        })

        it('guards the propose path when the multisig account is itself rekeyed to a quantum auth account', async () => {
            const result = await run(makeQuote('quote-msig-rekeyed-quantum'), {
                account: multisigAccount,
                signer: quantumAccount,
            })

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'signing',
                    reason: 'quantum-blocked',
                    translationKey:
                        'swap.execution.quantum_multisig_unsupported',
                },
            })
            expect(mockAddSignRequest).not.toHaveBeenCalled()
            expect(mockRegisterHandoff).not.toHaveBeenCalled()
        })

        it('keeps the quantum propose guard even when the quantum-swap flag is on', async () => {
            // The flag only lifts the FEE guard on the inline signing path;
            // quantum keys still can't take part in multisig signing.
            const result = await run(makeQuote('quote-msig-quantum-flag-on'), {
                account: multisigAccount,
                signer: quantumAccount,
                isQuantumSwapEnabled: true,
            })

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'signing',
                    reason: 'quantum-blocked',
                    translationKey:
                        'swap.execution.quantum_multisig_unsupported',
                },
            })
            expect(mockAddSignRequest).not.toHaveBeenCalled()
            expect(mockRegisterHandoff).not.toHaveBeenCalled()
        })
    })
})
