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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import { getAddress } from 'viem'
import type { Address } from 'viem'
import {
    SENDER,
    ROUTER,
    TOKEN,
} from '../../connect/callBatch/__tests__/harness'
import { ETHEREUM, evmScopeOf } from '../../__tests__/evm-chains'
import { fetchEvmTransactionSimulation } from '../../simulation/api/endpoints'
import type {
    EvmApprovalChange,
    EvmAssetChange,
    EvmTransactionSimulation,
} from '../../simulation/types'
import type { EvmPricedTransaction } from '../../transfer/fees'
import {
    evmSwapCallLimitsOf,
    SIMULATION_LAG_RETRY_MS,
    simulateEvmSwapCall,
    SWAP_SIMULATION_DEADLINE_MS,
    swapSimulationOverreachOf,
    type EvmSwapCallLimits,
} from '../simulate-swap-call'
import type { EvmSwapPlan } from '../validate-swap-transactions'

vi.mock('../../simulation/api/endpoints', () => ({
    fetchEvmTransactionSimulation: vi.fn(),
}))

const AMOUNT = 1_000_000n
const NATIVE = ETHEREUM.nativeAsset.assetId
const OTHER_TOKEN = getAddress('0x00000000000000000000000000000000000000cc')
const HELD_TOKEN = getAddress('0x00000000000000000000000000000000000000bb')
const ALLOWANCE_HOLDER = getAddress(
    '0x0000000000001fF3684f28c67538d4D072C22734',
)
const DEPOSIT_ADDRESS = getAddress('0x00000000000000000000000000000000000000aa')
const NFT = `${getAddress('0x00000000000000000000000000000000000000dd')}/7`
const scope = evmScopeOf(ETHEREUM)

const swapPlan = (overrides: Partial<EvmSwapPlan> = {}): EvmSwapPlan => ({
    approval: null,
    swap: { chainId: 1, to: ROUTER, value: 0n, data: '0x3593564c' },
    sourceToken: TOKEN,
    counterparty: ROUTER,
    isPaidOutLater: false,
    ...overrides,
})

const loss = (assetId: string, amount: bigint): EvmAssetChange => ({
    assetId,
    standard: 'erc20',
    amount: new Decimal((-amount).toString()),
})

const gain = (assetId: string, amount: bigint): EvmAssetChange => ({
    assetId,
    standard: 'erc20',
    amount: new Decimal(amount.toString()),
})

const allowance = (
    spender: Address,
    amount: bigint | undefined,
    overrides: Partial<EvmApprovalChange> = {},
): EvmApprovalChange => ({
    contract: TOKEN,
    spender,
    isCollectionWide: false,
    ...(amount !== undefined && { amount: new Decimal(amount.toString()) }),
    ...overrides,
})

const judge = (
    assetChanges: EvmAssetChange[],
    approvalChanges: EvmApprovalChange[],
    limits: EvmSwapCallLimits,
) =>
    swapSimulationOverreachOf({ assetChanges, approvalChanges }, limits, NATIVE)

const swapLimits = evmSwapCallLimitsOf({
    plan: swapPlan(),
    step: 'swap',
    amount: AMOUNT,
    allowanceBefore: 0n,
})
const approvalLimits = evmSwapCallLimitsOf({
    plan: swapPlan(),
    step: 'approval',
    amount: AMOUNT,
    allowanceBefore: 0n,
})
const nativeLimits = evmSwapCallLimitsOf({
    plan: swapPlan({
        sourceToken: null,
        swap: { chainId: 1, to: ROUTER, value: AMOUNT, data: '0x12345678' },
    }),
    step: 'swap',
    amount: AMOUNT,
    allowanceBefore: 0n,
})
const depositLimits = evmSwapCallLimitsOf({
    plan: swapPlan({
        swap: { chainId: 1, to: TOKEN, value: 0n, data: '0xa9059cbb' },
        counterparty: DEPOSIT_ADDRESS,
        isPaidOutLater: true,
    }),
    step: 'swap',
    amount: AMOUNT,
    allowanceBefore: 0n,
})

describe('evmSwapCallLimitsOf', () => {
    it('lets the approval move nothing and grant the swap contract', () => {
        expect(approvalLimits).toEqual({
            sourceToken: TOKEN,
            sourceTokenAmount: 0n,
            nativeAmount: 0n,
            spender: ROUTER,
            maxAllowance: AMOUNT,
        })
    })

    it('lets a contract swap move the amount and its own value', () => {
        expect(swapLimits).toEqual({
            sourceToken: TOKEN,
            sourceTokenAmount: AMOUNT,
            nativeAmount: 0n,
            spender: ROUTER,
            maxAllowance: AMOUNT,
        })
    })

    it('allows no spender on a deposit', () => {
        expect(depositLimits.spender).toBeNull()
    })

    it('bounds the allowance by the larger of the amount and what was held', () => {
        const held = evmSwapCallLimitsOf({
            plan: swapPlan(),
            step: 'swap',
            amount: AMOUNT,
            allowanceBefore: 5n * AMOUNT,
        })

        expect(held.maxAllowance).toBe(5n * AMOUNT)
        expect(swapLimits.maxAllowance).toBe(AMOUNT)
    })
})

describe('swapSimulationOverreachOf', () => {
    describe('passes', () => {
        it('a Uniswap token to ETH swap that spends its allowance down to zero', () => {
            expect(
                judge(
                    [loss(TOKEN, AMOUNT), gain(NATIVE, 400n)],
                    [allowance(ROUTER, 0n)],
                    swapLimits,
                ),
            ).toBeNull()
        })

        it('a 1inch ETH to USDC swap that sends its value', () => {
            expect(
                judge(
                    [loss(NATIVE, AMOUNT), gain(TOKEN, 3_000n)],
                    [],
                    nativeLimits,
                ),
            ).toBeNull()
        })

        it('a 0x token swap whose remaining allowance sits above the amount but within what was held', () => {
            const limits = evmSwapCallLimitsOf({
                plan: swapPlan({
                    swap: {
                        chainId: 1,
                        to: ALLOWANCE_HOLDER,
                        value: 0n,
                        data: '0x2213bc0b',
                    },
                    counterparty: ALLOWANCE_HOLDER,
                }),
                step: 'swap',
                amount: AMOUNT,
                allowanceBefore: 5n * AMOUNT,
            })

            expect(
                judge(
                    [loss(TOKEN, AMOUNT), gain(OTHER_TOKEN, 900n)],
                    [allowance(ALLOWANCE_HOLDER, 4n * AMOUNT)],
                    limits,
                ),
            ).toBeNull()
        })

        it('an XO token deposit', () => {
            expect(judge([loss(TOKEN, AMOUNT)], [], depositLimits)).toBeNull()
        })

        it('an XO native deposit', () => {
            expect(judge([loss(NATIVE, AMOUNT)], [], nativeLimits)).toBeNull()
        })

        it('the approval itself', () => {
            expect(
                judge([], [allowance(ROUTER, AMOUNT)], approvalLimits),
            ).toBeNull()
        })

        it('a revoke and tokens coming back, which never offset anything', () => {
            expect(
                judge(
                    [loss(TOKEN, AMOUNT), gain(HELD_TOKEN, 10n ** 30n)],
                    [
                        allowance(DEPOSIT_ADDRESS, 0n),
                        allowance(ALLOWANCE_HOLDER, 0n, {
                            isCollectionWide: true,
                        }),
                    ],
                    swapLimits,
                ),
            ).toBeNull()
        })

        it('an unlimited own-pair allowance when the account already held one', () => {
            const limits = evmSwapCallLimitsOf({
                plan: swapPlan(),
                step: 'swap',
                amount: AMOUNT,
                allowanceBefore: 2n ** 256n - 1n,
            })

            expect(
                judge(
                    [loss(TOKEN, AMOUNT)],
                    [allowance(ROUTER, undefined)],
                    limits,
                ),
            ).toBeNull()
        })
    })

    describe('refuses', () => {
        it('an unlisted bridge burning a held token the swap does not touch', () => {
            expect(
                judge(
                    [loss(TOKEN, AMOUNT), loss(HELD_TOKEN, 5n)],
                    [],
                    swapLimits,
                ),
            ).toContain(HELD_TOKEN.toLowerCase())
        })

        it('an NFT leaving', () => {
            expect(
                judge([loss(NFT, 1n), loss(TOKEN, AMOUNT)], [], swapLimits),
            ).not.toBeNull()
        })

        it('the source token over the amount', () => {
            expect(
                judge([loss(TOKEN, AMOUNT + 1n)], [], swapLimits),
            ).not.toBeNull()
        })

        it('losses of one asset reported in pieces that add up past the amount', () => {
            expect(
                judge([loss(TOKEN, AMOUNT), loss(TOKEN, 1n)], [], swapLimits),
            ).not.toBeNull()
        })

        it('any source token leaving on the approval', () => {
            expect(
                judge(
                    [loss(TOKEN, 1n)],
                    [allowance(ROUTER, AMOUNT)],
                    approvalLimits,
                ),
            ).not.toBeNull()
        })

        it('native value over what the call sends', () => {
            expect(
                judge([loss(NATIVE, AMOUNT + 1n)], [], nativeLimits),
            ).not.toBeNull()
            expect(judge([loss(NATIVE, 1n)], [], swapLimits)).not.toBeNull()
        })

        it('an unlimited own-pair allowance when the bound is finite', () => {
            expect(
                judge(
                    [loss(TOKEN, AMOUNT)],
                    [allowance(ROUTER, undefined)],
                    swapLimits,
                ),
            ).not.toBeNull()
        })

        it('an own-pair allowance above the bound', () => {
            expect(
                judge([], [allowance(ROUTER, AMOUNT + 1n)], approvalLimits),
            ).not.toBeNull()
        })

        it('an allowance to another spender or on another token', () => {
            expect(
                judge([], [allowance(DEPOSIT_ADDRESS, AMOUNT)], approvalLimits),
            ).not.toBeNull()
            expect(
                judge(
                    [],
                    [allowance(ROUTER, AMOUNT, { contract: OTHER_TOKEN })],
                    approvalLimits,
                ),
            ).not.toBeNull()
        })

        it('a collection-wide grant and a single-NFT approval', () => {
            expect(
                judge(
                    [],
                    [allowance(ROUTER, undefined, { isCollectionWide: true })],
                    swapLimits,
                ),
            ).not.toBeNull()
            expect(
                judge(
                    [],
                    [allowance(ROUTER, 1n, { tokenId: '7' })],
                    swapLimits,
                ),
            ).not.toBeNull()
        })

        it('any grant on a native-source swap or a deposit', () => {
            expect(
                judge(
                    [loss(NATIVE, AMOUNT)],
                    [allowance(ROUTER, 1n)],
                    nativeLimits,
                ),
            ).not.toBeNull()
            expect(
                judge(
                    [loss(TOKEN, AMOUNT)],
                    [allowance(DEPOSIT_ADDRESS, 1n)],
                    depositLimits,
                ),
            ).not.toBeNull()
        })
    })
})

describe('simulateEvmSwapCall', () => {
    const simulate = vi.mocked(fetchEvmTransactionSimulation)
    const chain = ETHEREUM
    const transaction: EvmPricedTransaction = {
        type: 'eip1559',
        chainId: 1,
        nonce: 3,
        to: ROUTER,
        value: 5n,
        data: '0x3593564c',
        gas: 21_000n,
        maxFeePerGas: 30n,
        maxPriorityFeePerGas: 2n,
    }
    const success = (
        assetChanges: EvmAssetChange[],
    ): EvmTransactionSimulation => ({
        status: 'success',
        blockNumber: 1,
        assetChanges,
        approvalChanges: [],
    })
    const reverted: EvmTransactionSimulation = {
        status: 'reverted',
        revertReason: 'STF',
    }
    const run = (isRetriedOnRevert = false) =>
        simulateEvmSwapCall({
            scope,
            chain,
            sender: SENDER,
            transaction,
            limits: swapLimits,
            isRetriedOnRevert,
        })

    beforeEach(() => {
        vi.useFakeTimers()
        simulate.mockReset()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('asks about the built transaction, from the sender', async () => {
        simulate.mockResolvedValue(success([]))

        await run()

        const [, , request] = simulate.mock.calls[0]
        expect(request).toMatchObject({
            from: SENDER,
            to: ROUTER,
            data: '0x3593564c',
            gas: 21_000n,
        })
        expect(request.value.toFixed()).toBe('5')
        expect(request.maxFeePerGas.toFixed()).toBe('30')
        expect(request.maxPriorityFeePerGas.toFixed()).toBe('2')
    })

    it('is within limits when the account only loses the swap', async () => {
        simulate.mockResolvedValue(success([loss(TOKEN, AMOUNT)]))

        await expect(run()).resolves.toEqual({ kind: 'within-limits' })
    })

    it('is an overreach when the account loses more', async () => {
        simulate.mockResolvedValue(success([loss(HELD_TOKEN, 1n)]))

        await expect(run()).resolves.toMatchObject({ kind: 'overreach' })
    })

    it.each([
        ['unavailable', { status: 'unavailable' } as const],
        ['reverted', reverted],
    ])('leaves the transaction unchecked when it is %s', async (_, answer) => {
        simulate.mockResolvedValue(answer)

        await expect(run()).resolves.toMatchObject({ kind: 'unchecked' })
        expect(simulate).toHaveBeenCalledTimes(1)
    })

    it('leaves the transaction unchecked when the request rejects', async () => {
        simulate.mockRejectedValue(new Error('unreadable answer'))

        await expect(run()).resolves.toMatchObject({
            kind: 'unchecked',
            reason: expect.stringContaining('unreadable answer'),
        })
    })

    it('leaves the transaction unchecked when the answer outlasts the deadline', async () => {
        simulate.mockReturnValue(new Promise(() => undefined))

        const verdict = run()
        await vi.advanceTimersByTimeAsync(SWAP_SIMULATION_DEADLINE_MS)

        await expect(verdict).resolves.toMatchObject({ kind: 'unchecked' })
    })

    it('simulates once more after a revert right after an approval, and judges that answer', async () => {
        simulate
            .mockResolvedValueOnce(reverted)
            .mockResolvedValueOnce(success([loss(HELD_TOKEN, 1n)]))

        const verdict = run(true)
        await vi.advanceTimersByTimeAsync(SIMULATION_LAG_RETRY_MS)

        await expect(verdict).resolves.toMatchObject({ kind: 'overreach' })
        expect(simulate).toHaveBeenCalledTimes(2)
    })

    it('leaves the transaction unchecked when it still reverts on the retry', async () => {
        simulate.mockResolvedValue(reverted)

        const verdict = run(true)
        await vi.advanceTimersByTimeAsync(SIMULATION_LAG_RETRY_MS)

        await expect(verdict).resolves.toMatchObject({ kind: 'unchecked' })
        expect(simulate).toHaveBeenCalledTimes(2)
    })
})
