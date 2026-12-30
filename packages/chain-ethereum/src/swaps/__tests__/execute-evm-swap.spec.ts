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

import type { MockInstance } from 'vitest'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { Decimal } from 'decimal.js'
import {
    encodeFunctionData,
    encodeFunctionResult,
    erc20Abi,
    getAddress,
    hexToBytes,
    isAddressEqual,
    keccak256,
    numberToHex,
    parseAbi,
    parseTransaction,
    serializeTransaction,
} from 'viem'
import type { Address, Hex } from 'viem'
import {
    initializeDatabase,
    resetDatabase,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import type { UnsignedTransaction } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import {
    getOpenSubmissionAttempts,
    type SubmissionAttempt,
    type TransactionSignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import type {
    ExecuteSwapParams,
    SwapExecutionContext,
    SwapOrder,
    SwapQuote,
} from '@perawallet/wallet-core-swaps'
import { EvmError, EvmErrorCode } from '../../blockchain/errors'
import type { EvmChain } from '../../chains/types'
import {
    fakeNode,
    ROUTER,
    SENDER,
    server,
    signAsSender,
    TOKEN,
} from '../../connect/callBatch/__tests__/harness'
import { testChainContext } from '../../__tests__/context'
import {
    AVALANCHE,
    BASE,
    BSC,
    eip155IdOf,
    ETHEREUM,
    evmScopeOf,
    OPTIMISM,
    POLYGON,
} from '../../__tests__/evm-chains'
import { readEvmTransaction } from '../../signing/adapter'
import { OP_STACK_ORACLE_ADDRESS } from '../../transfer/__tests__/op-stack-oracle'
import { VIEM_TRANSFER_NONCE_0 } from '../../signing/__tests__/fixtures'
import {
    submitAndRecordEthereumTransactions,
    waitForEvmReceipt,
} from '../../transfer/submission'
import { fetchEvmTransactionSimulation } from '../../simulation/api/endpoints'
import type { EvmTransactionSimulation } from '../../simulation/types'
import { executeEvmSwap } from '../execute-evm-swap'

vi.mock('@perawallet/wallet-core-signing', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-signing')>()
    return {
        ...actual,
        getOpenSubmissionAttempts: vi.fn(actual.getOpenSubmissionAttempts),
    }
})

vi.mock('../../transfer/submission', async importOriginal => {
    const actual =
        await importOriginal<typeof import('../../transfer/submission')>()
    return {
        ...actual,
        waitForEvmReceipt: vi.fn(actual.waitForEvmReceipt),
        submitAndRecordEthereumTransactions: vi.fn(
            actual.submitAndRecordEthereumTransactions,
        ),
    }
})

vi.mock('../../simulation/api/endpoints', async importOriginal => {
    const actual =
        await importOriginal<typeof import('../../simulation/api/endpoints')>()
    return { ...actual, fetchEvmTransactionSimulation: vi.fn() }
})

const AMOUNT = 1_000_000n
const ROUTER_NONCE = 99
const RICH = numberToHex(10n ** 21n)
const NATIVE = ETHEREUM.nativeAsset.assetId
const scope = evmScopeOf(ETHEREUM)
const ctx = testChainContext()

const encodeCall = (to: Address, data: Hex, value = 0n): string =>
    serializeTransaction({
        type: 'eip1559',
        chainId: 1,
        to,
        value,
        data,
        nonce: ROUTER_NONCE,
        gas: 1n,
        maxFeePerGas: 1n,
        maxPriorityFeePerGas: 1n,
    })

const APPROVE_TX = encodeCall(
    TOKEN,
    encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [ROUTER, AMOUNT],
    }),
)
const SWAP_TX = encodeCall(ROUTER, '0x3593564c')
const STRANGER = '0x00000000000000000000000000000000000000aa' as Address
const TRANSFER_DATA = encodeFunctionData({
    abi: erc20Abi,
    functionName: 'transfer',
    args: [STRANGER, AMOUNT],
})
const DEPOSIT_TX = encodeCall(TOKEN, TRANSFER_DATA)
// A transfer called on another contract: the denylist refuses it.
const REFUSED_TX = encodeCall(ROUTER, TRANSFER_DATA)

const HELD_TOKEN = getAddress('0x00000000000000000000000000000000000000bb')
// Not on the denylist: the validator lets it through, so only a simulation can stop it.
const BRIDGE_TX = encodeCall(
    ROUTER,
    encodeFunctionData({
        abi: parseAbi(['function bridgeOut(address to, uint256 amount)']),
        functionName: 'bridgeOut',
        args: [STRANGER, 1n],
    }),
)

const simulatedAs = (
    assetChanges: Array<[string, bigint]>,
    approvalChanges: Extract<
        EvmTransactionSimulation,
        { status: 'success' }
    >['approvalChanges'] = [],
): EvmTransactionSimulation => ({
    status: 'success',
    blockNumber: 1,
    assetChanges: assetChanges.map(([assetId, amount]) => ({
        assetId,
        standard: 'erc20',
        amount: new Decimal(amount.toString()),
    })),
    approvalChanges,
})

const orderOf = (transactions: string[]): SwapOrder => ({
    orderId: 'order-1',
    status: 'pending',
    expiresAt: null,
    steps: [
        {
            kind: 'sign-transactions',
            scope,
            purpose: 'swap',
            transactions,
            presignedTransactions: null,
            feeDelegation: null,
        },
    ],
})

const quoteOf = (assetId: string = TOKEN): SwapQuote =>
    ({
        quoteId: 'quote-1',
        assetIn: { unitName: 'TKN' },
        assetOut: { unitName: 'ETH' },
        fetchedAt: Date.now(),
        expiresAt: null,
        request: {
            sourceAsset: { ...scope, assetId },
            destinationAsset: { ...scope, assetId: NATIVE },
            sourceAmount: new Decimal(AMOUNT.toString()),
            sourceAddress: SENDER,
            destinationAddress: SENDER,
            slippage: null,
        },
    }) as unknown as SwapQuote

const inputOf = (
    overrides: Partial<ExecuteSwapParams> = {},
): ExecuteSwapParams => ({
    quote: quoteOf(),
    account: null,
    signer: null,
    signingSource: { name: 'Pera Swap', description: 'Swap' },
    onProgress: vi.fn(),
    isCancelled: () => false,
    ...overrides,
})

type Signing = (request: UnsignedTransactionSignRequest) => Promise<void>

const signs: Signing = async request => {
    const [unsigned] = request.txs as UnsignedTransaction[]
    await request.approve?.([await signAsSender(unsigned)])
}

const contextOf = (
    order: SwapOrder,
    signing: Signing = signs,
): SwapExecutionContext & { signed: UnsignedTransaction[] } => {
    const signed: UnsignedTransaction[] = []
    return {
        signed,
        scope,
        deviceId: null,
        addSignRequest: vi.fn((request: TransactionSignRequest) => {
            const unsignedRequest = request as UnsignedTransactionSignRequest
            signed.push(...(unsignedRequest.txs as UnsignedTransaction[]))
            void signing(unsignedRequest)
        }),
        createOrder: vi.fn(async () => order),
        reportOrder: vi.fn(async () => undefined),
        registerHandoff: vi.fn(),
        onOrderSubmitting: vi.fn(),
        onOrderRejected: vi.fn(),
    }
}

const run = (
    context: SwapExecutionContext,
    input: ExecuteSwapParams = inputOf(),
) => executeEvmSwap({ ctx, chain: ETHEREUM, input, context })

const allowance = (amount: bigint): Hex =>
    encodeFunctionResult({
        abi: erc20Abi,
        functionName: 'allowance',
        result: amount,
    })

const CANCELLED = {
    orderId: 'order-1',
    report: { status: 'cancelled' },
}

const attempt = (status: SubmissionAttempt['status'], txId = '0xother') =>
    ({ status, txIds: [txId] }) as unknown as SubmissionAttempt

const flushCancelReport = () => new Promise(resolve => setTimeout(resolve))

const callOn = (
    chain: EvmChain,
    { to, data, value }: { to: Address; data?: Hex; value?: bigint },
) =>
    serializeTransaction({
        type: 'eip1559',
        chainId: eip155IdOf(chain),
        to,
        data,
        value,
        nonce: ROUTER_NONCE,
        gas: 1n,
        maxFeePerGas: 1n,
        maxPriorityFeePerGas: 1n,
    })

// The node takes any signature, so one borrowed from a fixture stands in for
// the sender's on every chain.
const signsOn =
    (chain: EvmChain): Signing =>
    async request => {
        const [unsigned] = request.txs as UnsignedTransaction[]
        const { transaction } = readEvmTransaction(unsigned, chain)
        const { r, s } = parseTransaction(VIEM_TRANSFER_NONCE_0)
        const bytes = serializeTransaction(
            { ...transaction, type: 'eip1559' },
            { r: r as Hex, s: s as Hex, yParity: 0 },
        )
        await request.approve?.([
            {
                scope: unsigned.scope,
                id: keccak256(bytes),
                bytes: hexToBytes(bytes),
            },
        ])
    }

const fakeNodeForAnyChain = () =>
    fakeNode({
        balance: RICH,
        callResult: params => {
            const { to } = params[0] as { to: Address }
            return isAddressEqual(to, OP_STACK_ORACLE_ADDRESS)
                ? numberToHex(1_000n, { size: 32 })
                : '0x'
        },
    })

const runOn = async (
    chain: EvmChain,
    {
        sourceAssetId,
        destinationAssetId,
        transactions,
    }: {
        sourceAssetId: string
        destinationAssetId: string
        transactions: string[]
    },
) => {
    const chainScope = evmScopeOf(chain)
    const quote = quoteOf(sourceAssetId)
    const context = contextOf(
        {
            ...orderOf(transactions),
            steps: [
                {
                    kind: 'sign-transactions',
                    scope: chainScope,
                    purpose: 'swap',
                    transactions,
                    presignedTransactions: null,
                    feeDelegation: null,
                },
            ],
        },
        signsOn(chain),
    )
    const result = await executeEvmSwap({
        ctx: testChainContext({ chain }),
        chain,
        input: inputOf({
            quote: {
                ...quote,
                request: {
                    ...quote.request,
                    sourceAsset: { ...chainScope, assetId: sourceAssetId },
                    destinationAsset: {
                        ...chainScope,
                        assetId: destinationAssetId,
                    },
                },
            } as SwapQuote,
        }),
        context: { ...context, scope: chainScope },
    })
    return { result, signed: context.signed, scope: chainScope }
}

describe('executeEvmSwap', () => {
    let teardown: () => void

    beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
    afterAll(() => server.close())

    beforeEach(async () => {
        vi.mocked(fetchEvmTransactionSimulation)
            .mockReset()
            .mockResolvedValue({ status: 'unavailable' })
        const database = createTestDatabase()
        teardown = database.teardown
        await initializeDatabase({
            getDatabase: async () => database.db,
        } as unknown as Parameters<typeof initializeDatabase>[0])
    })

    afterEach(() => {
        server.resetHandlers()
        resetDatabase()
        teardown()
    })

    it('sends the approval, waits for it, then sends the swap and reports both', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        const result = await run(context)

        expect(result.kind).toBe('success')
        const [approveHash, swapHash] = [...node.sent.keys()]
        expect(node.events.indexOf(`send:${swapHash}`)).toBeGreaterThan(
            node.events.indexOf(`receipt:${approveHash}:0x1`),
        )
        expect(context.signed.map(tx => tx.summary?.kind)).toEqual([
            'approval',
            'swap',
        ])
        expect(context.reportOrder).toHaveBeenCalledWith({
            orderId: 'order-1',
            report: {
                status: 'sent',
                transactions: [
                    { scope, txHash: approveHash, purpose: 'approval' },
                    { scope, txHash: swapHash, purpose: 'swap' },
                ],
            },
        })
    })

    it('records the amount the approval grants, which can be under the swap', async () => {
        fakeNode({ balance: RICH })
        const granted = AMOUNT / 2n
        const partial = encodeCall(
            TOKEN,
            encodeFunctionData({
                abi: erc20Abi,
                functionName: 'approve',
                args: [ROUTER, granted],
            }),
        )
        const context = contextOf(orderOf([partial, SWAP_TX]))

        await run(context)

        expect(context.signed[0].summary?.amount?.value).toEqual(
            new Decimal(granted.toString()),
        )
    })

    it('skips the approval when the allowance already covers the amount', async () => {
        const node = fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        const result = await run(context)

        expect(result.kind).toBe('success')
        expect(context.signed.map(tx => tx.summary?.kind)).toEqual(['swap'])
        const [swapHash] = [...node.sent.keys()]
        expect(context.reportOrder).toHaveBeenCalledWith({
            orderId: 'order-1',
            report: {
                status: 'sent',
                transactions: [{ scope, txHash: swapHash, purpose: 'swap' }],
            },
        })
    })

    it('keeps the approval when the allowance falls short', async () => {
        fakeNode({ balance: RICH, callResult: allowance(AMOUNT - 1n) })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        await run(context)

        expect(context.signed).toHaveLength(2)
    })

    it('sets its own nonces, ignoring the router', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        await run(context)

        const nonces = context.signed.map(
            tx => readEvmTransaction(tx, ETHEREUM).transaction.nonce,
        )
        expect(nonces).toEqual([0, 1])
    })

    it('uses a real gas estimate, not the router gas', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf([SWAP_TX]))

        await run(context, inputOf())

        const { transaction } = readEvmTransaction(context.signed[0], ETHEREUM)
        expect(transaction.gas).toBeGreaterThan(1n)
        expect(transaction.maxFeePerGas).toBeGreaterThan(1n)
    })

    it('signs nothing the validator refuses, and cancels the order', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf([REFUSED_TX]))

        const result = await run(context, inputOf())

        expect(result).toEqual({
            kind: 'failed',
            failure: { phase: 'prepare', reason: 'quote-mismatch' },
        })
        expect(context.addSignRequest).not.toHaveBeenCalled()
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('refuses unreadable bytes the same way', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf(['0xdeadbeef']))

        const result = await run(context)

        expect(result).toMatchObject({
            failure: { reason: 'quote-mismatch' },
        })
        expect(context.addSignRequest).not.toHaveBeenCalled()
    })

    it('cancels when the approval reverts, before any swap', async () => {
        const node = fakeNode({
            balance: RICH,
            statusFor: to =>
                to.toLowerCase() === TOKEN.toLowerCase() ? '0x0' : '0x1',
        })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        const result = await run(context)

        expect(result).toMatchObject({
            failure: {
                phase: 'submission',
                reason: 'reverted',
                step: 'approval',
            },
        })
        expect(node.sentCount()).toBe(1)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('cancels when the approval is rejected', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf(
            orderOf([APPROVE_TX, SWAP_TX]),
            request => request.reject?.() ?? Promise.resolve(),
        )

        const result = await run(context)

        expect(result).toEqual({ kind: 'user-rejected' })
        expect(node.sentCount()).toBe(0)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('stamps a failed approval signature with the approval step', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf(
            orderOf([APPROVE_TX, SWAP_TX]),
            request =>
                request.error?.(new Error('device failed')) ??
                Promise.resolve(),
        )

        const result = await run(context)

        expect(result).toMatchObject({
            failure: {
                phase: 'signing',
                reason: 'signing-failed',
                step: 'approval',
            },
        })
        expect(node.sentCount()).toBe(0)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('cancels with a stale quote when the order expires during the approval', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf({
            ...orderOf([APPROVE_TX, SWAP_TX]),
            expiresAt: Date.now() - 1,
        })

        const result = await run(context)

        const [approveHash] = [...node.sent.keys()]
        expect(result).toEqual({
            kind: 'stale-quote',
            approvalTxId: approveHash,
        })
        expect(node.sentCount()).toBe(1)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('cancels with a stale quote when the quote ages out during the approval', async () => {
        const node = fakeNode({ balance: RICH })
        const order = orderOf([APPROVE_TX, SWAP_TX])
        const context = contextOf(order)
        const quote = quoteOf()
        vi.mocked(context.createOrder).mockImplementation(async () => {
            quote.expiresAt = Date.now() - 1
            return order
        })

        const result = await run(context, inputOf({ quote }))

        const [approveHash] = [...node.sent.keys()]
        expect(result).toEqual({
            kind: 'stale-quote',
            approvalTxId: approveHash,
        })
        expect(node.sentCount()).toBe(1)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('sends no swap whose order has expired when it needs no approval', async () => {
        const node = fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
        const context = contextOf({
            ...orderOf([APPROVE_TX, SWAP_TX]),
            expiresAt: Date.now() - 1,
        })

        const result = await run(context)

        expect(result).toEqual({ kind: 'stale-quote' })
        expect(context.signed).toEqual([])
        expect(node.sentCount()).toBe(0)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('sends no swap whose order expires while it is being signed', async () => {
        const node = fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
        const order = {
            ...orderOf([APPROVE_TX, SWAP_TX]),
            expiresAt: Date.now() + 60_000,
        }
        const context = contextOf(order, async request => {
            order.expiresAt = Date.now() - 1
            await signs(request)
        })

        const result = await run(context)

        expect(result).toEqual({ kind: 'stale-quote' })
        expect(context.signed.map(tx => tx.summary?.kind)).toEqual(['swap'])
        expect(node.sentCount()).toBe(0)
        expect(context.onOrderSubmitting).not.toHaveBeenCalled()
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('says the approval went out when the order expires while the swap is signed', async () => {
        const node = fakeNode({ balance: RICH })
        const order = {
            ...orderOf([APPROVE_TX, SWAP_TX]),
            expiresAt: Date.now() + 60_000,
        }
        const context = contextOf(order, async request => {
            const [unsigned] = request.txs as UnsignedTransaction[]
            if (unsigned.summary?.kind === 'swap') {
                order.expiresAt = Date.now() - 1
            }
            await signs(request)
        })

        const result = await run(context)

        expect(result).toEqual({ kind: 'stale-quote', isApprovalSent: true })
        expect(context.signed).toHaveLength(2)
        expect(node.sentCount()).toBe(1)
        expect(context.onOrderSubmitting).not.toHaveBeenCalled()
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('sends a swap whose order is still live once signed', async () => {
        const node = fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
        const context = contextOf({
            ...orderOf([APPROVE_TX, SWAP_TX]),
            expiresAt: Date.now() + 60_000,
        })

        const result = await run(context)

        expect(result.kind).toBe('success')
        expect(node.sentCount()).toBe(1)
    })

    it('cancels when the swap is rejected after the approval landed', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf(
            orderOf([APPROVE_TX, SWAP_TX]),
            async request => {
                const [unsigned] = request.txs as UnsignedTransaction[]
                if (unsigned.summary?.kind === 'swap') {
                    await request.reject?.()
                    return
                }
                await signs(request)
            },
        )

        const result = await run(context)

        expect(result).toEqual({ kind: 'user-rejected' })
        expect(node.sentCount()).toBe(1)
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('cancels when the swap cannot be estimated', async () => {
        fakeNode({ balance: RICH, unestimable: ROUTER })
        const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

        const result = await run(context)

        expect(result).toMatchObject({
            failure: {
                phase: 'prepare',
                reason: 'prepare-failed',
                step: 'swap',
            },
        })
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('fails on a reverted swap, already reported as sent', async () => {
        fakeNode({ balance: RICH, statusFor: () => '0x0' })
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(context)

        expect(result).toMatchObject({
            failure: { phase: 'submission', reason: 'reverted', step: 'swap' },
        })
        expect(context.reportOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                report: expect.objectContaining({ status: 'sent' }),
            }),
        )
    })

    it('stamps a swap submission failure with the swap step', async () => {
        fakeNode({ balance: RICH })
        vi.mocked(submitAndRecordEthereumTransactions).mockRejectedValueOnce(
            new Error('node unreachable'),
        )
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(context)

        expect(result).toMatchObject({
            failure: {
                phase: 'submission',
                reason: 'submission-failed',
                step: 'swap',
            },
        })
    })

    it('succeeds when the receipt does not arrive in time', async () => {
        fakeNode({ balance: RICH })
        vi.mocked(waitForEvmReceipt).mockRejectedValueOnce(
            new EvmError(EvmErrorCode.TIMEOUT),
        )
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(context)

        expect(result).toMatchObject({
            kind: 'success',
            isUnconfirmed: true,
        })
    })

    it('is not held up by an attempt that is only awaiting finality', async () => {
        fakeNode({ balance: RICH })
        vi.mocked(getOpenSubmissionAttempts).mockResolvedValueOnce([
            attempt('confirming'),
        ])
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(context)

        expect(result.kind).toBe('success')
    })

    it.each(['submitted', 'unknown'] as const)(
        'refuses to rebuild over a %s attempt',
        async status => {
            fakeNode({ balance: RICH })
            vi.mocked(getOpenSubmissionAttempts).mockResolvedValueOnce([
                attempt(status),
            ])
            const context = contextOf(orderOf([SWAP_TX]))

            const result = await run(context)

            expect(result).toEqual({ kind: 'verifying-previous' })
            expect(context.addSignRequest).not.toHaveBeenCalled()
        },
    )

    it('refuses to rebuild when the attempts cannot be read', async () => {
        fakeNode({ balance: RICH })
        vi.mocked(getOpenSubmissionAttempts).mockRejectedValueOnce(
            new Error('database closed'),
        )
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(context)

        expect(result).toEqual({ kind: 'verifying-previous' })
    })

    it('refuses at the exact cost, before signing, when the balance cannot pay', async () => {
        fakeNode({ balance: '0x0', callResult: allowance(0n) })
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(
            context,
            inputOf({ account: {} as ExecuteSwapParams['account'] }),
        )

        expect(result).toMatchObject({
            failure: {
                phase: 'prepare',
                reason: 'insufficient-native-balance',
                chainId: 'ethereum',
                step: 'swap',
            },
        })
        expect(context.addSignRequest).not.toHaveBeenCalled()
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('orders a swap the ceiling estimate says the account cannot pay', async () => {
        // Enough for a deposit's exact cost, short of the 400k-gas ceiling.
        fakeNode({ balance: numberToHex(10n ** 15n) })
        const context = contextOf(orderOf([DEPOSIT_TX]))

        const result = await run(
            context,
            inputOf({ account: {} as ExecuteSwapParams['account'] }),
        )

        expect(result.kind).toBe('success')
    })

    it('cancels an order when the user leaves before signing', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf([SWAP_TX]))
        let isCancelled = false
        vi.mocked(context.createOrder).mockImplementation(async () => {
            isCancelled = true
            return orderOf([SWAP_TX])
        })

        const result = await run(
            context,
            inputOf({ isCancelled: () => isCancelled }),
        )

        expect(result).toEqual({ kind: 'cancelled' })
        expect(context.addSignRequest).not.toHaveBeenCalled()
        await flushCancelReport()
        expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
    })

    it('refuses a stale quote before doing anything', async () => {
        const context = contextOf(orderOf([SWAP_TX]))

        const result = await run(
            context,
            inputOf({
                quote: { ...quoteOf(), fetchedAt: undefined },
            }),
        )

        expect(result).toEqual({ kind: 'stale-quote' })
        expect(context.createOrder).not.toHaveBeenCalled()
    })

    it('flags the broadcast before it sends', async () => {
        fakeNode({ balance: RICH })
        const context = contextOf(orderOf([SWAP_TX]))

        await run(context)

        expect(context.onOrderSubmitting).toHaveBeenCalledWith('order-1', {
            isPaidOutLater: false,
        })
        expect(context.onOrderRejected).not.toHaveBeenCalled()
    })

    it('sends a token deposit alone, to the deposit address, paid out later', async () => {
        const node = fakeNode({ balance: RICH })
        const context = contextOf(orderOf([DEPOSIT_TX]))

        const result = await run(context)

        const [depositHash] = [...node.sent.keys()]
        expect(result).toEqual({
            kind: 'success',
            orderId: 'order-1',
            txIds: [depositHash],
            isPaidOutLater: true,
            isUnconfirmed: false,
        })
        expect(context.signed.map(tx => tx.summary?.counterparty)).toEqual([
            getAddress(STRANGER),
        ])
        expect(context.onOrderSubmitting).toHaveBeenCalledWith('order-1', {
            isPaidOutLater: true,
        })
    })
    it.each([BASE, BSC, AVALANCHE, POLYGON, OPTIMISM])(
        'runs the same approval then swap on $row.id, signed and sent for it',
        async chain => {
            const token = getAddress(chain.row.defaultSwapReceiveAssetId!)
            const approve = callOn(chain, {
                to: token,
                data: encodeFunctionData({
                    abi: erc20Abi,
                    functionName: 'approve',
                    args: [ROUTER, AMOUNT],
                }),
            })
            const node = fakeNodeForAnyChain()

            const { result, signed, scope } = await runOn(chain, {
                sourceAssetId: token,
                destinationAssetId: chain.nativeAsset.assetId,
                transactions: [
                    approve,
                    callOn(chain, { to: ROUTER, data: '0x3593564c' }),
                ],
            })

            const chainId = eip155IdOf(chain)
            expect(result.kind).toBe('success')
            expect(
                [...node.sent.values()].map(
                    raw => parseTransaction(raw).chainId,
                ),
            ).toEqual([chainId, chainId])
            expect(signed.map(tx => tx.scope)).toEqual([scope, scope])
        },
    )

    it.each([BSC, AVALANCHE, POLYGON, OPTIMISM])(
        'sends a native deposit on $row.id',
        async chain => {
            const node = fakeNodeForAnyChain()

            const { result } = await runOn(chain, {
                sourceAssetId: chain.nativeAsset.assetId,
                destinationAssetId: chain.row.defaultSwapReceiveAssetId!,
                transactions: [callOn(chain, { to: STRANGER, value: AMOUNT })],
            })

            expect(result.kind).toBe('success')
            const [sent] = [...node.sent.values()].map(raw =>
                parseTransaction(raw),
            )
            expect(sent).toMatchObject({
                chainId: eip155IdOf(chain),
                value: AMOUNT,
            })
            expect(sent.data).toBeUndefined()
        },
    )

    describe('with an approval an earlier run landed', () => {
        const APPROVAL_HASH = '0xapproval'

        it('signs and sends only the swap while that approval is still open', async () => {
            const node = fakeNode({
                balance: RICH,
                callResult: allowance(AMOUNT),
            })
            vi.mocked(getOpenSubmissionAttempts).mockResolvedValueOnce([
                attempt('submitted', APPROVAL_HASH),
            ])
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            const result = await run(
                context,
                inputOf({ approvalTxId: APPROVAL_HASH }),
            )

            expect(result.kind).toBe('success')
            expect(context.signed.map(tx => tx.summary?.kind)).toEqual(['swap'])
            expect(node.sentCount()).toBe(1)
        })

        it('is still held up by any other open attempt', async () => {
            fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
            vi.mocked(getOpenSubmissionAttempts).mockResolvedValueOnce([
                attempt('submitted', APPROVAL_HASH),
                attempt('submitted'),
            ])
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            const result = await run(
                context,
                inputOf({ approvalTxId: APPROVAL_HASH }),
            )

            expect(result).toEqual({ kind: 'verifying-previous' })
            expect(context.addSignRequest).not.toHaveBeenCalled()
        })

        it('signs nothing when the new order needs an approval for another contract', async () => {
            const node = fakeNode({ balance: RICH, callResult: allowance(0n) })
            const approveStranger = encodeCall(
                TOKEN,
                encodeFunctionData({
                    abi: erc20Abi,
                    functionName: 'approve',
                    args: [STRANGER, AMOUNT],
                }),
            )
            const context = contextOf(
                orderOf([approveStranger, encodeCall(STRANGER, '0x3593564c')]),
            )

            const result = await run(
                context,
                inputOf({ approvalTxId: APPROVAL_HASH }),
            )

            expect(result).toStrictEqual({ kind: 'stale-quote' })
            expect(context.addSignRequest).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
            await flushCancelReport()
            expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
        })

        it('refuses a swap that pays less than the refreshed minimum, as after an approval', async () => {
            const node = fakeNode({
                balance: RICH,
                callResult: allowance(AMOUNT),
            })
            vi.mocked(fetchEvmTransactionSimulation).mockResolvedValue(
                simulatedAs([
                    [TOKEN, -AMOUNT],
                    [NATIVE, 99n],
                ]),
            )
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            const result = await run(
                context,
                inputOf({
                    approvalTxId: APPROVAL_HASH,
                    quote: {
                        ...quoteOf(),
                        minimumAmountOut: new Decimal(100),
                    },
                }),
            )

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'prepare',
                    reason: 'below-minimum',
                    step: 'swap',
                },
            })
            expect(node.sentCount()).toBe(0)
        })

        it('retries a swap whose first simulation reverts', async () => {
            fakeNode({ balance: RICH, callResult: allowance(AMOUNT) })
            const simulate = vi.mocked(fetchEvmTransactionSimulation)
            simulate.mockResolvedValue(simulatedAs([[TOKEN, -AMOUNT]]))
            simulate.mockResolvedValueOnce({ status: 'reverted' })
            const context = contextOf(orderOf([SWAP_TX]))

            const result = await run(
                context,
                inputOf({ approvalTxId: APPROVAL_HASH }),
            )

            expect(result.kind).toBe('success')
            expect(simulate).toHaveBeenCalledTimes(2)
        }, 15_000)
    })

    describe('simulation', () => {
        const simulate = vi.mocked(fetchEvmTransactionSimulation)
        let warn: MockInstance<typeof logger.warn> | undefined

        afterEach(() => {
            warn?.mockRestore()
            warn = undefined
        })

        const ownPair = (amount: bigint) => ({
            contract: TOKEN,
            spender: ROUTER,
            isCollectionWide: false,
            amount: new Decimal(amount.toString()),
        })

        it('simulates the approval before it is signed and the swap only after the approval is mined', async () => {
            fakeNode({ balance: RICH })
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))
            vi.mocked(waitForEvmReceipt).mockClear()

            const result = await run(context)

            expect(result.kind).toBe('success')
            const [onApproval, onSwap] = simulate.mock.invocationCallOrder
            const [signsApproval] = vi.mocked(context.addSignRequest).mock
                .invocationCallOrder
            const [approvalMined] =
                vi.mocked(waitForEvmReceipt).mock.invocationCallOrder
            expect(simulate).toHaveBeenCalledTimes(2)
            expect(onApproval).toBeLessThan(signsApproval)
            expect(onSwap).toBeGreaterThan(approvalMined)
            expect(
                simulate.mock.calls.map(([, , request]) => request.from),
            ).toEqual([SENDER, SENDER])
        })

        it('simulates a token deposit and sends it', async () => {
            fakeNode({ balance: RICH })
            simulate.mockResolvedValue(simulatedAs([[TOKEN, -AMOUNT]]))
            const context = contextOf(orderOf([DEPOSIT_TX]))

            const result = await run(context)

            expect(result.kind).toBe('success')
            expect(simulate).toHaveBeenCalledTimes(1)
            expect(simulate.mock.calls[0][2].to).toBe(TOKEN)
        })

        it('refuses a swap through an unlisted bridge that burns a held token, signing nothing', async () => {
            const node = fakeNode({ balance: RICH })
            simulate.mockResolvedValue(
                simulatedAs([
                    [TOKEN, -AMOUNT],
                    [HELD_TOKEN, -5n],
                ]),
            )
            const context = contextOf(orderOf([BRIDGE_TX]))

            const result = await run(context)

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'prepare',
                    reason: 'simulation-refused',
                    isApprovalSent: false,
                },
            })
            expect(context.addSignRequest).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
            await flushCancelReport()
            expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
        })

        it.each([
            ['no approval', [SWAP_TX], AMOUNT, {}, 0],
            ['its approval', [APPROVE_TX, SWAP_TX], 0n, { step: 'swap' }, 1],
        ] as const)(
            'refuses a swap that pays less than the quoted minimum after %s',
            async (_, transactions, held, step, sentCount) => {
                const node = fakeNode({
                    balance: RICH,
                    allowance: allowance(held),
                })
                simulate.mockImplementation(async (_scope, _chain, { to }) =>
                    to === TOKEN
                        ? simulatedAs([])
                        : simulatedAs([
                              [TOKEN, -AMOUNT],
                              [NATIVE, 99n],
                          ]),
                )
                const context = contextOf(orderOf([...transactions]))

                const result = await run(
                    context,
                    inputOf({
                        quote: {
                            ...quoteOf(),
                            minimumAmountOut: new Decimal(100),
                        },
                    }),
                )

                expect(result).toEqual({
                    kind: 'failed',
                    failure: {
                        phase: 'prepare',
                        reason: 'below-minimum',
                        ...step,
                    },
                })
                expect(node.sentCount()).toBe(sentCount)
                await flushCancelReport()
                expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
            },
        )

        it('refuses a swap that takes twice the amount after its approval landed, leaving only the approval', async () => {
            const node = fakeNode({ balance: RICH })
            simulate.mockImplementation(async (_scope, _chain, { to }) =>
                to === TOKEN
                    ? simulatedAs(
                          [],
                          [
                              {
                                  contract: TOKEN,
                                  spender: ROUTER,
                                  isCollectionWide: false,
                                  amount: new Decimal(AMOUNT.toString()),
                              },
                          ],
                      )
                    : simulatedAs([[TOKEN, -2n * AMOUNT]]),
            )
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            const result = await run(context)

            expect(result).toEqual({
                kind: 'failed',
                failure: {
                    phase: 'prepare',
                    reason: 'simulation-refused',
                    isApprovalSent: true,
                    step: 'swap',
                },
            })
            expect(context.signed.map(tx => tx.summary?.kind)).toEqual([
                'approval',
            ])
            expect(node.sentCount()).toBe(1)
            await flushCancelReport()
            expect(context.reportOrder).toHaveBeenCalledWith(CANCELLED)
        })

        it('retries a swap that reverts right after its approval and sends it once the retry passes', async () => {
            fakeNode({ balance: RICH })
            simulate.mockImplementation(async (_scope, _chain, { to }) =>
                to === TOKEN
                    ? simulatedAs([], [ownPair(AMOUNT)])
                    : simulatedAs([[TOKEN, -AMOUNT]]),
            )
            simulate.mockResolvedValueOnce(simulatedAs([], [ownPair(AMOUNT)]))
            simulate.mockResolvedValueOnce({ status: 'reverted' })
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            const result = await run(context)

            expect(result.kind).toBe('success')
            expect(simulate).toHaveBeenCalledTimes(3)
            expect(context.signed.map(tx => tx.summary?.kind)).toEqual([
                'approval',
                'swap',
            ])
        }, 15_000)

        it('does not retry an approval that reverts in simulation', async () => {
            fakeNode({ balance: RICH })
            simulate.mockResolvedValueOnce({ status: 'reverted' })
            simulate.mockResolvedValue(simulatedAs([[TOKEN, -AMOUNT]]))
            const context = contextOf(orderOf([APPROVE_TX, SWAP_TX]))

            await run(context)

            expect(simulate).toHaveBeenCalledTimes(2)
        })

        it('lets a swap with no approval spend what is left of an allowance it already held', async () => {
            fakeNode({ balance: RICH, callResult: allowance(5n * AMOUNT) })
            simulate.mockResolvedValue(
                simulatedAs([[TOKEN, -AMOUNT]], [ownPair(4n * AMOUNT)]),
            )
            const context = contextOf(orderOf([SWAP_TX]))

            const result = await run(context)

            expect(result.kind).toBe('success')
            expect(context.signed.map(tx => tx.summary?.kind)).toEqual(['swap'])
        })

        it('refuses a remaining allowance above what the account held', async () => {
            fakeNode({ balance: RICH, callResult: allowance(5n * AMOUNT) })
            simulate.mockResolvedValue(
                simulatedAs([[TOKEN, -AMOUNT]], [ownPair(6n * AMOUNT)]),
            )
            const context = contextOf(orderOf([SWAP_TX]))

            const result = await run(context)

            expect(result.kind).toBe('failed')
            expect(context.addSignRequest).not.toHaveBeenCalled()
        })

        it('does not refuse a swap over an allowance it could not read', async () => {
            fakeNode({ balance: RICH })
            simulate.mockResolvedValue(
                simulatedAs([[TOKEN, -AMOUNT]], [ownPair(9n * AMOUNT)]),
            )
            warn = vi.spyOn(logger, 'warn')
            const context = contextOf(orderOf([SWAP_TX]))

            const result = await run(context)

            expect(result.kind).toBe('success')
            expect(warn).toHaveBeenCalledWith(
                '[swap] allowance read failed',
                expect.anything(),
            )
        })

        it.each([
            ['no simulation is available', { status: 'unavailable' }],
            ['the request fails', new Error('timeout')],
        ])(
            'goes ahead on the denylist and logs the gap when %s',
            async (_, answer) => {
                fakeNode({ balance: RICH })
                if (answer instanceof Error) {
                    simulate.mockRejectedValue(answer)
                } else {
                    simulate.mockResolvedValue(
                        answer as EvmTransactionSimulation,
                    )
                }
                warn = vi.spyOn(logger, 'warn')
                const context = contextOf(orderOf([SWAP_TX]))

                const result = await run(context)

                expect(result.kind).toBe('success')
                expect(warn).toHaveBeenCalledWith(
                    '[swap] no simulation, signing on the denylist alone',
                    expect.objectContaining({ step: 'swap' }),
                )
            },
        )
    })
})
