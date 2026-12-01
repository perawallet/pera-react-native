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

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest'
import { Decimal } from 'decimal.js'
import type { Hex } from 'viem'
import { recordTransactionBatch } from '@perawallet/wallet-core-signing'
import {
    initializeDatabase,
    resetDatabase,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { testChainContext } from '../../../__tests__/context'
import { ARBITRUM, BASE, ETHEREUM } from '../../../__tests__/evm-chains'
import { OP_STACK_ORACLE_ADDRESS } from '../../../transfer/__tests__/op-stack-oracle'
import {
    createEvmPlannerAdapter,
    readEvmTransaction,
} from '../../../signing/adapter'
import {
    createEthereumReviewer,
    ethereumCallSummary,
    ethereumViewOf,
} from '../../../signing/review'
import { prepareEthereumCallBatch, previewEthereumCall } from '../prepare'
import {
    APPROVE,
    ROUTER,
    SENDER,
    SWAP,
    TOKEN,
    fakeNode,
    server,
} from './harness'

const ctx = testChainContext()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('prepareEthereumCallBatch', () => {
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        teardown = result.teardown
        await initializeDatabase({
            getDatabase: async () => result.db,
        } as unknown as Parameters<typeof initializeDatabase>[0])
        fakeNode()
    })

    afterEach(() => {
        resetDatabase()
        teardown()
    })

    it('Given an approve-then-swap batch, when prepared, then the approval is priced and the swap is a preview', async () => {
        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            batchId: 'batch-1',
            from: SENDER,
            calls: [APPROVE, SWAP],
        })

        expect(prepared.batchId).toBe('batch-1')
        expect(ethereumViewOf(prepared.first, ETHEREUM)).toMatchObject({
            to: APPROVE.to,
            gas: 78_000n,
            nonce: 0,
        })
        expect(prepared.following).toHaveLength(1)
        expect(ethereumViewOf(prepared.following[0], ETHEREUM)).toEqual(
            expect.objectContaining({
                kind: 'contract-call',
                to: SWAP.to,
                isPreview: true,
            }),
        )
        expect(prepared.following[0].summary.kind).toBe('contract-call')
        const { maxFeePerGas } = readEvmTransaction(
            prepared.first,
            ETHEREUM,
        ).transaction
        expect(prepared.following[0].payload).toMatchObject({
            maxFeePerGasCeiling: maxFeePerGas! * 2n,
        })
        expect(prepared.request).toMatchObject({
            maxFeePerGasCeiling: maxFeePerGas! * 2n,
        })
    })

    it('Given a later call the node estimates cheaply, when prepared, then its preview carries the floor as its cap, and a bounded fee', async () => {
        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE, SWAP],
        })
        const { maxFeePerGas } = readEvmTransaction(
            prepared.first,
            ETHEREUM,
        ).transaction
        // 65 000 padded to 78 000 and doubled stays under the 500 000 floor.
        const gasCeiling = 500_000n

        expect(prepared.following[0].payload).toMatchObject({ gasCeiling })
        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, gasCeiling],
        })
        expect(ethereumViewOf(prepared.following[0], ETHEREUM)).toMatchObject({
            isPreview: true,
            maxFee: new Decimal((gasCeiling * maxFeePerGas! * 2n).toString()),
        })
    })

    it('Given a later call whose doubled padded estimate is past the floor, when prepared, then that is its cap', async () => {
        // 300 000, padded to 360 000.
        fakeNode({ gas: '0x493e0' })

        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE, SWAP],
        })

        expect(prepared.following[0].payload).toMatchObject({
            gasCeiling: 720_000n,
        })
    })

    it('Given a node that simulates the batch in order, when prepared, then a later call that reverts on its own is capped at its doubled padded simulated gas', async () => {
        // The swap reverts alone; simulated after its approval it uses 300 000, padded to 360 000.
        fakeNode({ unestimable: ROUTER, simulatedGas: ['0xb54c', '0x493e0'] })

        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE, SWAP],
        })
        const { maxFeePerGas } = readEvmTransaction(
            prepared.first,
            ETHEREUM,
        ).transaction

        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, 720_000n],
        })
        expect(ethereumViewOf(prepared.following[0], ETHEREUM)).toMatchObject({
            maxFee: new Decimal((720_000n * maxFeePerGas! * 2n).toString()),
        })
    })

    it.each([
        [
            "the node's maxUsedGas over gasUsed",
            // 400 000 peak, padded to 480 000; gasUsed alone would give 720 000.
            { simulatedMaxUsedGas: ['0xb54c', '0x61a80'] as const },
            960_000n,
        ],
        [
            'the block gas limit over the padded simulated gas',
            // 360 000 padded, held to a 330 000 block.
            { simulatedBlockGasLimit: '0x50910' as const },
            660_000n,
        ],
    ])(
        'Given a simulated batch, when prepared, then the swap cap takes %s',
        async (_, simulation, gasCeiling) => {
            fakeNode({
                unestimable: ROUTER,
                simulatedGas: ['0xb54c', '0x493e0'],
                ...simulation,
            })

            const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [APPROVE, SWAP],
            })

            expect(prepared.request).toMatchObject({
                gasCeilings: [undefined, gasCeiling],
            })
        },
    )

    it.each([
        ['the approval fails', ['failure', '0x493e0'] as const],
        ['the swap fails', ['0xb54c', 'failure'] as const],
    ])(
        'Given a simulation in which %s, when prepared, then the swap falls back to its own estimate',
        async (_, simulatedGas) => {
            fakeNode({ unestimable: ROUTER, simulatedGas })

            const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [APPROVE, SWAP],
            })

            expect(prepared.request).toMatchObject({
                gasCeilings: [undefined, undefined],
            })
            expect(
                ethereumViewOf(prepared.following[0], ETHEREUM),
            ).not.toHaveProperty('maxFee')
        },
    )

    it.each([
        ['the approval', ['0x0', '0x493e0'] as const, 720_000n],
        ['the swap', ['0xb54c', '0x0'] as const, undefined],
    ])(
        "Given a simulation that reports %s below a transfer's gas, when prepared, then that call falls back to its own estimate and the others keep theirs",
        async (_, simulatedGas, swapCeiling) => {
            fakeNode({ unestimable: ROUTER, simulatedGas })

            const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [APPROVE, SWAP],
            })

            expect(prepared.request).toMatchObject({
                gasCeilings: [undefined, swapCeiling],
            })
        },
    )

    it('Given a chain whose estimate folds the L1 data fee into gas, when prepared, then the batch is not simulated and a swap that reverts alone has no cap', async () => {
        fakeNode({ unestimable: ROUTER, simulatedGas: ['0xb54c', '0x493e0'] })

        const prepared = await prepareEthereumCallBatch(
            testChainContext({ chain: ARBITRUM }),
            ARBITRUM,
            { from: SENDER, calls: [APPROVE, SWAP] },
        )

        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, undefined],
        })
        expect(
            ethereumViewOf(prepared.following[0], ARBITRUM),
        ).not.toHaveProperty('maxFee')
    })

    it('Given a node without eth_simulateV1 and a later call that reverts until the call before it lands, when prepared, then its preview has no cap and no fee', async () => {
        fakeNode({ unestimable: ROUTER })

        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE, SWAP],
        })

        expect(prepared.following[0].payload).not.toHaveProperty('gasCeiling')
        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, undefined],
        })
        expect(
            ethereumViewOf(prepared.following[0], ETHEREUM),
        ).not.toHaveProperty('maxFee')
    })

    it('Given the OP-stack surcharge cannot be read for a later call, when prepared, then its gas cap still holds and its fee has no figure', async () => {
        let oracleReads = 0
        fakeNode({
            callResult: params => {
                const [{ to }] = params as [{ to: Hex }]
                if (
                    to.toLowerCase() !== OP_STACK_ORACLE_ADDRESS.toLowerCase()
                ) {
                    return '0x'
                }
                oracleReads += 1
                // The first call's L1 and operator fee reads answer; the later call's come back empty.
                return oracleReads <= 2 ? `0x${'0'.repeat(64)}` : '0x'
            },
        })

        const prepared = await prepareEthereumCallBatch(
            testChainContext({ chain: BASE }),
            BASE,
            { from: SENDER, calls: [APPROVE, SWAP] },
        )

        expect(prepared.following[0].payload).toMatchObject({
            gasCeiling: 500_000n,
            isSurchargeUnknown: true,
        })
        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, 500_000n],
        })
        expect(ethereumViewOf(prepared.following[0], BASE)).not.toHaveProperty(
            'maxFee',
        )
    })

    it("Given an approval after the first call, when prepared, then its preview keeps the dApp's plain claim and names the approval only in its History summary", async () => {
        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [SWAP, APPROVE],
        })

        expect(prepared.following[0].summary).toEqual(
            ethereumCallSummary(APPROVE, ETHEREUM),
        )
        expect(prepared.following[0].historySummary).toMatchObject({
            kind: 'approval',
            counterparty: ROUTER,
            title: { key: 'transactions.list_item.approve_asset' },
            titleAssets: { asset: { assetId: TOKEN } },
        })
    })

    it('Given a preview, when the planner is asked to sign it, then it refuses', async () => {
        const { following } = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE, SWAP],
        })

        expect(() =>
            createEvmPlannerAdapter(ETHEREUM).plan(following[0]),
        ).toThrow('never signed')
    })

    it('Given no id from the dApp, when prepared, then the wallet picks one', async () => {
        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            from: SENDER,
            calls: [APPROVE],
        })

        expect(prepared.batchId).toEqual(expect.any(String))
        expect(prepared.batchId.length).toBeGreaterThan(0)
        expect(prepared.request).toMatchObject({ batchId: prepared.batchId })
    })

    it('Given the sender already used the id on another EVM chain, when prepared, then it is refused with 5720 too', async () => {
        await recordTransactionBatch({
            scope: { chainId: 'polygon', networkId: 'mainnet' },
            sender: SENDER,
            batchId: 'batch-1',
            approvalToken: 'approval-1',
            payload: { calls: [] },
            txIds: [],
        })

        await expect(
            prepareEthereumCallBatch(ctx, ETHEREUM, {
                batchId: 'batch-1',
                from: SENDER,
                calls: [APPROVE, SWAP],
            }),
        ).rejects.toMatchObject({ wireCode: 5720 })
    })

    it('Given the sender already used the id, when prepared, then it is refused with 5720 before anything is built', async () => {
        await recordTransactionBatch({
            scope: ctx.getScope(),
            sender: SENDER,
            batchId: 'batch-1',
            approvalToken: 'approval-1',
            payload: { calls: [] },
            txIds: [],
        })

        await expect(
            prepareEthereumCallBatch(ctx, ETHEREUM, {
                batchId: 'batch-1',
                from: SENDER,
                calls: [APPROVE, SWAP],
            }),
        ).rejects.toMatchObject({ wireCode: 5720 })
    })
})

describe('matching a built call to the preview the user approved', () => {
    const { matchesApprovedPreview } = createEthereumReviewer({
        chain: ETHEREUM,
    }).policy
    const match = (
        ...args: Parameters<NonNullable<typeof matchesApprovedPreview>>
    ) => matchesApprovedPreview?.(...args)

    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        teardown = result.teardown
        await initializeDatabase({
            getDatabase: async () => result.db,
        } as unknown as Parameters<typeof initializeDatabase>[0])
        fakeNode()
    })

    afterEach(() => {
        resetDatabase()
        teardown()
    })

    const built = async (call = SWAP) =>
        (
            await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [call],
            })
        ).first

    // Far above anything the fixture node prices, unless a test lowers it.
    const previewOf = (
        call = SWAP,
        ceiling = 10n ** 18n,
        gasCeiling?: bigint,
    ) =>
        previewEthereumCall(
            ctx.getScope(),
            ETHEREUM,
            call,
            ceiling,
            gasCeiling === undefined ? undefined : { gasCeiling },
        )

    it('Given the swap built once reached, when matched to its preview, then it matches though it gained nonce, gas and fees', async () => {
        expect(match(await built(), await previewOf())).toBe(true)
    })

    it.each([
        ['other calldata', { ...SWAP, data: '0xdeadbeef' as const }],
        ['another target', { ...SWAP, to: TOKEN }],
        ['another value', { ...SWAP, value: 1n }],
    ])(
        'Given a preview with %s, when matched, then it does not match',
        async (_, shown) => {
            expect(match(await built(), await previewOf(shown))).toBe(false)
        },
    )

    it('Given the first call as the review showed it priced, when its rebuild is matched, then it matches', async () => {
        expect(match(await built(), await built())).toBe(true)
    })

    it('Given a preview standing in for the built call, when matched, then it does not match', async () => {
        expect(match(await previewOf(), await previewOf())).toBe(false)
    })

    it('Given a preview from another account, when matched, then it does not match', async () => {
        const other = await previewOf({ ...SWAP, from: ROUTER })

        expect(match(await built(), other)).toBe(false)
    })

    it('Given a call priced above the ceiling its preview carried, when matched, then it does not match', async () => {
        const call = await built()
        const { maxFeePerGas } = readEvmTransaction(call, ETHEREUM).transaction

        expect(match(call, await previewOf(SWAP, maxFeePerGas! - 1n))).toBe(
            false,
        )
        expect(match(call, await previewOf(SWAP, maxFeePerGas!))).toBe(true)
    })

    it('Given a call built with more gas than its preview capped, when matched, then it does not match', async () => {
        const call = await built()
        const { gas } = readEvmTransaction(call, ETHEREUM).transaction

        expect(match(call, await previewOf(SWAP, undefined, gas - 1n))).toBe(
            false,
        )
        expect(match(call, await previewOf(SWAP, undefined, gas))).toBe(true)
    })

    it('Given the first call rebuilt at more than twice the fee the review priced, when matched, then it does not match', async () => {
        const call = await built()
        const { transaction } = readEvmTransaction(call, ETHEREUM)
        const cheaper = {
            ...call,
            payload: {
                ...(call.payload as object),
                transaction: {
                    ...transaction,
                    maxFeePerGas: transaction.maxFeePerGas! / 2n - 1n,
                },
            },
        }

        expect(match(call, cheaper)).toBe(false)
    })
})
