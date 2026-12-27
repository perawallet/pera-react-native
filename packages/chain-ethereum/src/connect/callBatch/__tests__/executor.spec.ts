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
    onTestFinished,
    vi,
} from 'vitest'
import {
    bytesToHex,
    encodeFunctionData,
    erc20Abi,
    getAddress,
    keccak256,
    parseTransaction,
    type Hex,
} from 'viem'
import type {
    ChainScope,
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    findTransactionBatch,
    getSubmissionAttemptsAtNonce,
    recordSubmissionAttempt,
    getSubmissionAttemptsWithHistoryEntry,
    recordTransactionBatch,
    resolveSubmissionAttempt,
    retireReviewApproval,
    setOpenSubmissionStatus,
    REVIEW_APPROVAL_TTL_MS,
    updateTransactionBatch,
    type SubmissionAttempt,
    type TransactionBatch,
} from '@perawallet/wallet-core-signing'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    initializeDatabase,
    resetDatabase,
} from '@perawallet/wallet-core-database'
import type { Database } from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { TEST_RPC_URL, testChainContext } from '../../../__tests__/context'
import {
    evmRpcHandlers,
    EvmRpcErrorFixture,
} from '../../../blockchain/msw-handlers'
import { ETHEREUM } from '../../../__tests__/evm-chains'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { evmCapabilityDefaults } from '../../../capability-defaults'
import {
    resumeEthereumCallBatches,
    runEthereumCallBatch,
    startEthereumCallBatch,
    type CallBatchExecutorDeps,
} from '../executor'
import { ETH_IN_V3_EXACT_IN } from '../../../signing/__tests__/contract-action-fixtures'
import { createEthereumReviewer } from '../../../signing/review'
import { prepareEthereumCallBatch } from '../prepare'
import { callsStatusCodeOf } from '../status'
import {
    APPROVE,
    ROUTER,
    SENDER,
    SWAP,
    TOKEN,
    fakeNode,
    server,
    signAsSender,
} from './harness'

vi.mock('@perawallet/wallet-core-signing', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-signing')>()
    return {
        ...actual,
        retireReviewApproval: vi.fn(actual.retireReviewApproval),
        getSubmissionAttemptsAtNonce: vi.fn(
            actual.getSubmissionAttemptsAtNonce,
        ),
    }
})

const MAINNET: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const APPROVAL = { token: 'approval-1' }
const ctx = testChainContext()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const deps: CallBatchExecutorDeps = {
    signTransaction: signAsSender,
    whenUnlocked: async () => {},
    confirmationTimeoutMs: 300,
}

const PAYLOAD = {
    calls: [APPROVE, SWAP].map(({ to, value, data }) => ({
        to,
        value: value.toString(),
        data,
    })),
    // Far above anything the fixture node prices.
    maxFeePerGasCeiling: (10n ** 18n).toString(),
}

const readBatch = async (
    batchId = 'batch-1',
    sender = SENDER,
): Promise<TransactionBatch> => {
    const batch = await findTransactionBatch({
        chainId: 'ethereum',
        batchId,
        senders: [sender],
    })
    if (!batch) throw new Error(`no batch ${batchId}`)
    return batch
}

const settled = async (
    batchId = 'batch-1',
    sender = SENDER,
): Promise<TransactionBatch> => {
    let batch = await readBatch(batchId, sender)
    for (let i = 0; i < 100 && batch.outcome === 'running'; i++) {
        await new Promise(resolve => setTimeout(resolve, 20))
        batch = await readBatch(batchId, sender)
    }
    return batch
}

/** Approves the batch as the review would: call 1 signed, the rest left to the executor. */
const approve = async (
    calls = [APPROVE, SWAP],
    overrides = deps,
    approval = APPROVAL,
) => {
    const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
        batchId: 'batch-1',
        from: calls[0].from,
        calls,
    })
    const first = await signAsSender(prepared.first)
    await startEthereumCallBatch(
        ctx,
        ETHEREUM,
        prepared,
        first,
        approval,
        overrides,
    )
    return first
}

describe('call batch execution', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await initializeDatabase({
            getDatabase: async () => result.db,
        } as unknown as Parameters<typeof initializeDatabase>[0])
    })

    afterEach(() => {
        resetDatabase()
        teardown()
    })

    it('Given an approve-then-swap batch, when it runs, then the swap is sent only after the approval has a receipt', async () => {
        const node = fakeNode()

        const first = await approve()
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'confirmed', position: 1 })
        expect(batch.txIds).toHaveLength(2)
        expect(batch.txIds[0]).toBe(first.id)
        const [approval, swap] = batch.txIds
        expect(node.events.indexOf(`send:${swap}`)).toBeGreaterThan(
            node.events.indexOf(`receipt:${approval}:0x1`),
        )
        expect(callsStatusCodeOf(batch)).toBe(200)
    })

    it('Given the swap is reached, when it is signed in the background, then it names the approved review and the swap position on it', async () => {
        fakeNode()
        const approvals: unknown[] = []

        await approve(undefined, {
            ...deps,
            signTransaction: async (tx, approval) => {
                approvals.push(approval)
                return signAsSender(tx)
            },
        })
        await settled()

        expect(approvals).toEqual([{ token: 'approval-1', positions: [1] }])
    })

    it('Given the swap reverts, when the batch runs, then it stops reverted at the swap', async () => {
        fakeNode({
            statusFor: to =>
                to.toLowerCase() === ROUTER.toLowerCase() ? '0x0' : '0x1',
        })

        await approve()
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'reverted', position: 1 })
        expect(callsStatusCodeOf(batch)).toBe(600)
    })

    it('Given the approval reverts, when the batch runs, then the swap is never sent', async () => {
        const node = fakeNode({
            statusFor: to =>
                to.toLowerCase() === TOKEN.toLowerCase() ? '0x0' : '0x1',
        })

        await approve()
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'reverted', position: 0 })
        expect(node.sentCount()).toBe(1)
        expect(callsStatusCodeOf(batch)).toBe(500)
    })

    it('Given the network fee spikes past twice what the review priced, when the swap is reached, then the batch fails there and the swap is never signed', async () => {
        const node = fakeNode({ baseFeeAfterFirstSend: '0x2540be400' })
        let signings = 0

        await approve(undefined, {
            ...deps,
            signTransaction: async (tx, approval) => {
                signings += 1
                return deps.signTransaction!(tx, approval)
            },
        })
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'failed', position: 1 })
        expect(signings).toBe(0)
        expect(node.sentCount()).toBe(1)
        expect(callsStatusCodeOf(batch)).toBe(600)
    })

    it('Given the swap needs more gas once reached than the cap its review showed, when it is reached, then the batch fails there and the swap is never signed', async () => {
        // 65 000 at review caps the swap at the 500 000 floor; 500 000 pads to 600 000.
        const node = fakeNode({ gasAfterFirstSend: '0x7a120' })
        let signings = 0

        await approve(undefined, {
            ...deps,
            signTransaction: async (tx, approval) => {
                signings += 1
                return deps.signTransaction!(tx, approval)
            },
        })
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'failed', position: 1 })
        expect(signings).toBe(0)
        expect(node.sentCount()).toBe(1)
    })

    it('Given the swap could not be estimated at review, when it is reached needing more gas, then it is signed as before', async () => {
        // The approval landing is what lets the swap estimate at all.
        const node = fakeNode({
            unestimable: ROUTER,
            gasAfterFirstSend: '0x30d40',
        })

        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            batchId: 'batch-1',
            from: SENDER,
            calls: [APPROVE, SWAP],
        })
        await startEthereumCallBatch(
            ctx,
            ETHEREUM,
            prepared,
            await signAsSender(prepared.first),
            APPROVAL,
            deps,
        )
        const batch = await settled()

        expect(prepared.request).toMatchObject({
            gasCeilings: [undefined, undefined],
        })
        expect(batch).toMatchObject({ outcome: 'confirmed', position: 1 })
        expect(node.sentCount()).toBe(2)
    })

    it('Given an approved review, when its batch settles, then the approval is retired, and not before', async () => {
        fakeNode()
        vi.mocked(retireReviewApproval).mockClear()
        const token = 'approval-of-this-batch'

        await approve(undefined, deps, { token })
        const batch = await settled()

        expect(batch.outcome).toBe('confirmed')
        expect(retireReviewApproval).toHaveBeenCalledTimes(1)
        expect(retireReviewApproval).toHaveBeenCalledWith({ token })
    })

    it('Given a locked app, when the swap is reached, then it waits for the unlock', async () => {
        const node = fakeNode()
        let unlock = () => {}
        const unlocked = new Promise<void>(resolve => {
            unlock = resolve
        })
        let reachUnlock = () => {}
        const reachedUnlock = new Promise<void>(resolve => {
            reachUnlock = resolve
        })

        await approve(undefined, {
            ...deps,
            whenUnlocked: () => {
                reachUnlock()
                return unlocked
            },
        })
        await reachedUnlock

        expect(node.sentCount()).toBe(1)
        expect((await readBatch()).outcome).toBe('running')

        unlock()
        expect(await settled()).toMatchObject({ outcome: 'confirmed' })
        expect(node.sentCount()).toBe(2)
    })

    it('Given a locked app, when the unlock comes after the approval expired, then the native send waiting on it is never signed', async () => {
        const node = fakeNode()
        const signTransaction = vi.fn(signAsSender)
        let unlock = () => {}
        const unlocked = new Promise<void>(resolve => {
            unlock = resolve
        })
        let reachUnlock = () => {}
        const reachedUnlock = new Promise<void>(resolve => {
            reachUnlock = resolve
        })
        const nativeSend: typeof SWAP = { ...SWAP, value: 1n, data: '0x' }

        await approve([APPROVE, nativeSend], {
            ...deps,
            signTransaction,
            whenUnlocked: () => {
                reachUnlock()
                return unlocked
            },
        })
        await reachedUnlock
        const expiredAt = Date.now() + REVIEW_APPROVAL_TTL_MS + 1
        const now = vi.spyOn(Date, 'now').mockReturnValue(expiredAt)
        onTestFinished(() => now.mockRestore())
        unlock()

        expect(await settled()).toMatchObject({
            outcome: 'failed',
            position: 1,
        })
        expect(signTransaction).not.toHaveBeenCalled()
        expect(node.sentCount()).toBe(1)
    })

    it('Given a native send queued behind another sign request, when it is signed after the approval expired, then the signed bytes are dropped and never sent', async () => {
        const node = fakeNode()
        let release = () => {}
        const released = new Promise<void>(resolve => {
            release = resolve
        })
        let reachSigning = () => {}
        const reachedSigning = new Promise<void>(resolve => {
            reachSigning = resolve
        })
        const nativeSend: typeof SWAP = { ...SWAP, value: 1n, data: '0x' }

        await approve([APPROVE, nativeSend], {
            ...deps,
            signTransaction: async (tx, approval) => {
                if (approval.positions[0] === 1) {
                    reachSigning()
                    await released
                }
                return signAsSender(tx)
            },
        })
        await reachedSigning
        const expiredAt = Date.now() + REVIEW_APPROVAL_TTL_MS + 1
        const now = vi.spyOn(Date, 'now').mockReturnValue(expiredAt)
        onTestFinished(() => now.mockRestore())
        release()

        expect(await settled()).toMatchObject({
            outcome: 'failed',
            position: 1,
            signedRaw: null,
        })
        expect(node.sentCount()).toBe(1)
    })

    it('Given the swap fails before it reaches the node, when the batch runs, then it fails rather than rebuilding it forever', async () => {
        const node = fakeNode()
        const unreadable: CallBatchExecutorDeps = {
            ...deps,
            signTransaction: async unsigned => ({
                ...(await signAsSender(unsigned)),
                bytes: new Uint8Array([1, 2, 3]),
            }),
        }

        await approve(undefined, unreadable)
        const batch = await settled()

        expect(batch).toMatchObject({ outcome: 'failed', position: 1 })
        expect(node.sentCount()).toBe(1)
    })

    it('Given a call that is never mined, when its wait runs out, then the batch is left running for the next tick', async () => {
        fakeNode({ isMining: false })
        const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
            batchId: 'batch-1',
            from: SENDER,
            calls: [APPROVE, SWAP],
        })
        const first = await signAsSender(prepared.first)
        const recorded = await recordTransactionBatch({
            scope: MAINNET,
            sender: SENDER,
            batchId: 'batch-1',
            approvalToken: APPROVAL.token,
            payload: PAYLOAD,
            txIds: [first.id],
            signedRaw: bytesToHex(first.bytes),
        })

        await runEthereumCallBatch(ctx, ETHEREUM, recorded, deps)

        expect(await readBatch()).toMatchObject({
            outcome: 'running',
            position: 0,
        })
    })

    describe('history entries', () => {
        const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2')
        const WETH_APPROVE = {
            ...APPROVE,
            to: WETH,
        }

        const summaryOf = async (txId: string) => {
            const attempts = await getSubmissionAttemptsWithHistoryEntry({
                db,
                scope: MAINNET,
            })
            return attempts.find(attempt => attempt.txIds.includes(txId as Hex))
                ?.historyEntry?.summary
        }

        const setContractDecoding = (isOn: boolean) =>
            vi.spyOn(getProvider().chains, 'capabilities').mockReturnValue({
                ...evmCapabilityDefaults,
                contractDecoding: isOn,
            })

        afterEach(() => vi.restoreAllMocks())

        it('Given a batch that approves a token, when its calls are recorded, then each row names what the calldata did', async () => {
            fakeNode()

            const first = await approve()
            const batch = await settled()

            expect(await summaryOf(first.id)).toMatchObject({
                kind: 'approval',
                counterparty: ROUTER,
                titleAssets: { asset: { assetId: TOKEN } },
            })
            expect(await summaryOf(batch.txIds[1]!)).toMatchObject({
                kind: 'contract-call',
                title: {
                    key: 'transactions.list_item.contract_interaction',
                },
            })
        })

        it("Given contract decoding is on, when an approval on a known token is recorded, then its row shows the spender rather than the token's protocol name", async () => {
            fakeNode()
            setContractDecoding(true)

            const first = await approve([WETH_APPROVE])
            await settled()

            const summary = await summaryOf(first.id)
            expect(summary?.kind).toBe('approval')
            expect(summary?.subtitle).toBeUndefined()
            expect(summary?.counterparty).toBe(ROUTER)
        })

        it('Given contract decoding is off, when an approval on a known contract is recorded, then its row has no subtitle', async () => {
            fakeNode()
            setContractDecoding(false)

            const first = await approve([WETH_APPROVE])
            await settled()

            const summary = await summaryOf(first.id)
            expect(summary?.kind).toBe('approval')
            expect(summary?.subtitle).toBeUndefined()
        })

        it('Given contract decoding is on, when a batched swap that pays ETH is signed in the background, then its row names the swap and signing still needs the approved review', async () => {
            fakeNode()
            setContractDecoding(true)
            // The router only reads as a swap for the account it pays out to.
            const swapper = ETH_IN_V3_EXACT_IN.from
            const signedInBackground: UnsignedTransaction[] = []

            await approve([{ ...APPROVE, from: swapper }, ETH_IN_V3_EXACT_IN], {
                ...deps,
                signTransaction: async (tx, approval) => {
                    signedInBackground.push(tx)
                    return deps.signTransaction!(tx, approval)
                },
            })
            const batch = await settled('batch-1', swapper)
            const reviewer = createEthereumReviewer({ chain: ETHEREUM })
            const decoded = await reviewer.decoder.decode(signedInBackground, {
                scope: MAINNET,
                heldAddresses: [swapper],
                isWalletBuilt: true,
                capabilities: getProvider().chains.capabilities('ethereum'),
            })

            expect((await summaryOf(batch.txIds[1]!))?.kind).toBe('swap')
            expect(signedInBackground.map(tx => tx.summary.kind)).toEqual([
                'contract-call',
            ])
            expect(
                reviewer.policy.autoApproveLocal({ ...decoded, warnings: [] }),
            ).toBe(false)
        })
    })

    describe('resume', () => {
        const LANDED = `0x${'aa'.repeat(32)}`
        const OTHER_SEND = {
            txIds: [`0x${'bb'.repeat(32)}`],
            rawTransaction: null,
        } as unknown as SubmissionAttempt

        /** Answers the nonce lookups made once batch-1 has saved its signed call. */
        const onLookupOnceSaved = (
            answer: (batch: TransactionBatch) => Promise<SubmissionAttempt[]>,
        ) => {
            const lookup = vi.mocked(getSubmissionAttemptsAtNonce)
            const original = lookup.getMockImplementation()!
            onTestFinished(() => {
                lookup.mockImplementation(original)
            })
            lookup.mockImplementation(async params => {
                const batch = await readBatch()
                return batch.signedRaw === null
                    ? original(params)
                    : answer(batch)
            })
        }

        const recordAt = (
            txIds: string[],
            position = 0,
            signedRaw?: string,
            batchId = 'batch-1',
        ) =>
            recordTransactionBatch({
                scope: MAINNET,
                sender: SENDER,
                batchId,
                approvalToken: APPROVAL.token,
                payload: PAYLOAD,
                txIds,
                ...(signedRaw && { signedRaw }),
            }).then(async batch => {
                if (position === 0) return batch
                await updateTransactionBatch({
                    id: batch.id,
                    expected: batch,
                    txIds,
                    signedRaw: signedRaw ?? null,
                    position,
                    outcome: 'running',
                })
                return { ...batch, position }
            })

        it('Given a batch that reached the swap with the approval landed, when it resumes, then only the swap is sent', async () => {
            const node = fakeNode()
            const approval = `0x${'aa'.repeat(32)}`
            await recordAt([approval], 1)

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            const batch = await readBatch()
            expect(batch).toMatchObject({ outcome: 'confirmed', position: 1 })
            expect(batch.txIds[0]).toBe(approval)
            expect(node.sentCount()).toBe(1)
            expect(node.events[0]).toBe(`send:${batch.txIds[1]}`)
        })

        it('Given a rate-limited node when the swap is reached, when later ticks resume the batch, then it waits and the swap is sent once the node answers', async () => {
            const node = fakeNode({ rateLimitedEstimates: 2 })
            await recordAt([LANDED], 1)

            for (let tick = 0; tick < 2; tick++) {
                await resumeEthereumCallBatches(ctx, ETHEREUM, deps)
                expect(await readBatch()).toMatchObject({
                    outcome: 'running',
                    position: 1,
                    txIds: [LANDED],
                })
            }
            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
            expect(node.sentCount()).toBe(1)
        })

        it('Given a node that has not seen the approval yet, when the next tick resumes the batch, then the swap it refused to estimate is sent', async () => {
            fakeNode({ unestimable: ROUTER })
            await recordAt([LANDED], 1)
            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)
            expect(await readBatch()).toMatchObject({ outcome: 'running' })

            fakeNode()
            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
        })

        it('Given the swap still cannot be estimated on the next tick, when the batch resumes, then it fails there and sends nothing', async () => {
            const node = fakeNode({ unestimable: ROUTER })
            await recordAt([LANDED], 1)

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)
            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            const batch = await readBatch()
            expect(batch).toMatchObject({ outcome: 'failed', position: 1 })
            expect(node.sentCount()).toBe(0)
            expect(callsStatusCodeOf(batch)).toBe(600)
        })

        it('Given the approval was sent before the restart, when it resumes, then it is awaited, never re-sent', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            // On the node and on the ledger, as a send that outlived the app.
            node.sent.set(signed.id as Hex, '0x')
            await recordSubmissionAttempt({
                scope: MAINNET,
                txIds: [signed.id],
                flow: 'batch',
                sender: SENDER,
            })
            await recordAt([signed.id])

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            const batch = await readBatch()
            expect(batch).toMatchObject({ outcome: 'confirmed', position: 1 })
            expect(batch.txIds[0]).toBe(signed.id)
            expect(node.sentCount()).toBe(1)
            expect(node.events[0]).not.toBe(`send:${signed.id}`)
        })

        it('Given a recorded approval with no bytes and no trace of a send, when it resumes, then the batch fails rather than signing it a second time', async () => {
            const node = fakeNode()
            const signTransaction = vi.fn(signAsSender)
            const lost = keccak256('0x01')
            await recordAt([lost])

            await resumeEthereumCallBatches(ctx, ETHEREUM, {
                ...deps,
                signTransaction,
            })

            expect(await readBatch()).toMatchObject({
                outcome: 'failed',
                position: 0,
                txIds: [lost],
            })
            expect(signTransaction).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
        })

        it('Given the app died between recording the approval and sending it, when it resumes, then the same signed bytes go out and the batch carries on', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            // On the ledger, never on the node: the crash beat the send.
            await recordSubmissionAttempt({
                scope: MAINNET,
                txIds: [signed.id],
                flow: 'batch',
                sender: SENDER,
            })
            await recordAt([signed.id], 0, bytesToHex(signed.bytes))

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            const batch = await readBatch()
            expect(batch).toMatchObject({
                outcome: 'confirmed',
                position: 1,
                signedRaw: null,
            })
            expect(batch.txIds[0]).toBe(signed.id)
            expect(node.events[0]).toBe(`send:${signed.id}`)
            expect(node.sentCount()).toBe(2)
        })

        it('Given the ledger cannot be read when the approval is sent, when the batch runs, then it sends nothing and stays running, and the next tick sends the same bytes', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            const recorded = await recordAt(
                [signed.id],
                0,
                bytesToHex(signed.bytes),
            )
            vi.mocked(getSubmissionAttemptsAtNonce).mockRejectedValueOnce(
                new Error('database is locked'),
            )

            await runEthereumCallBatch(ctx, ETHEREUM, recorded, deps)

            expect(await readBatch()).toMatchObject({
                outcome: 'running',
                position: 0,
            })
            expect(node.sentCount()).toBe(0)

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
            expect(node.events[0]).toBe(`send:${signed.id}`)
        })

        it('Given the ledger still cannot be read a day after the batch was approved, when the approval is sent, then the batch fails unsent rather than retrying forever', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            vi.spyOn(Date, 'now').mockReturnValueOnce(
                Date.now() - REVIEW_APPROVAL_TTL_MS - 1,
            )
            const recorded = await recordAt(
                [signed.id],
                0,
                bytesToHex(signed.bytes),
            )
            vi.mocked(getSubmissionAttemptsAtNonce).mockRejectedValueOnce(
                new Error('database is locked'),
            )

            await runEthereumCallBatch(ctx, ETHEREUM, recorded, deps)

            expect(await readBatch()).toMatchObject({
                outcome: 'failed',
                position: 0,
            })
            expect(node.sentCount()).toBe(0)
        })

        it.each(['submitted', 'confirmed'] as const)(
            'Given another send took the nonce while the swap was being signed, when it is %s by the time signing returns, then nothing is saved or sent and the next tick signs at the next nonce',
            async status => {
                const node = fakeNode()
                await recordAt([LANDED], 1)
                const nonces: Optional<number>[] = []
                const signing = {
                    ...deps,
                    signTransaction: async (tx: UnsignedTransaction) => {
                        const signed = await signAsSender(tx)
                        const raw = bytesToHex(signed.bytes)
                        nonces.push(parseTransaction(raw).nonce)
                        if (nonces.length > 1) return signed
                        const [txId] = OTHER_SEND.txIds
                        const id = await recordSubmissionAttempt({
                            scope: MAINNET,
                            txIds: [txId],
                            flow: 'pipeline',
                            sender: SENDER,
                            nonce: 0,
                        })
                        if (status === 'confirmed') {
                            node.sent.set(txId as Hex, raw)
                            await resolveSubmissionAttempt({ id, status })
                        }
                        return signed
                    },
                }

                await resumeEthereumCallBatches(ctx, ETHEREUM, signing)

                expect(await readBatch()).toMatchObject({
                    outcome: 'running',
                    position: 1,
                    txIds: [LANDED],
                    signedRaw: null,
                })
                expect(node.sentCount()).toBe(0)

                await resumeEthereumCallBatches(ctx, ETHEREUM, signing)

                expect(nonces).toEqual([0, 1])
                expect(await readBatch()).toMatchObject({
                    outcome: 'confirmed',
                })
                expect(node.sentCount()).toBe(1)
            },
        )

        it('Given the node cannot say which nonce is free once the swap is signed, when it is reached, then nothing is saved or sent and the batch stays running', async () => {
            const node = fakeNode()
            await recordAt([LANDED], 1)

            await resumeEthereumCallBatches(ctx, ETHEREUM, {
                ...deps,
                signTransaction: async tx => {
                    server.use(
                        ...evmRpcHandlers({
                            rpcUrl: TEST_RPC_URL,
                            responses: {
                                eth_getTransactionCount: new EvmRpcErrorFixture(
                                    3,
                                    'unavailable',
                                ),
                            },
                        }),
                    )
                    return signAsSender(tx)
                },
            })

            expect(await readBatch()).toMatchObject({
                outcome: 'running',
                txIds: [LANDED],
                signedRaw: null,
            })
            expect(node.sentCount()).toBe(0)
        })

        it('Given another send holds the nonce of a first call signed on its review, when it is sent, then the batch fails and the call is never signed again', async () => {
            const node = fakeNode()
            const signTransaction = vi.fn(signAsSender)
            const { first } = await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [APPROVE],
            })
            const signed = await signAsSender(first)
            await recordAt([signed.id], 0, bytesToHex(signed.bytes))
            vi.mocked(getSubmissionAttemptsAtNonce).mockResolvedValueOnce([
                OTHER_SEND,
            ])

            for (let tick = 0; tick < 2; tick++) {
                await resumeEthereumCallBatches(ctx, ETHEREUM, {
                    ...deps,
                    signTransaction,
                })
            }

            expect(await readBatch()).toMatchObject({
                outcome: 'failed',
                position: 0,
                txIds: [signed.id],
            })
            expect(signTransaction).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
        })

        it('Given another context sent the saved swap while its signer meets a taken nonce, when the batch runs, then it waits on that swap and signs no second one', async () => {
            const node = fakeNode()
            const signTransaction = vi.fn(signAsSender)
            await recordAt([LANDED], 1)
            onLookupOnceSaved(async ({ txIds, signedRaw }) => {
                node.sent.set(txIds[1] as Hex, signedRaw as Hex)
                return [OTHER_SEND]
            })

            for (let tick = 0; tick < 2; tick++) {
                await resumeEthereumCallBatches(ctx, ETHEREUM, {
                    ...deps,
                    signTransaction,
                })
            }

            expect(signTransaction).toHaveBeenCalledOnce()
            expect(await readBatch()).toMatchObject({
                outcome: 'confirmed',
                txIds: [LANDED, ...node.sent.keys()],
            })
        })

        it('Given one batch is still sending its call, when another batch of the account reaches its own, then that one is not signed until the first is on the ledger', async () => {
            fakeNode()
            const signTransaction = vi.fn(signAsSender)
            await recordAt([LANDED], 1)
            const other = await recordAt([LANDED], 1, undefined, 'batch-2')
            onLookupOnceSaved(async () => {
                await runEthereumCallBatch(ctx, ETHEREUM, other, {
                    ...deps,
                    signTransaction,
                })
                return []
            })

            await runEthereumCallBatch(ctx, ETHEREUM, await readBatch(), deps)

            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
            expect(signTransaction).not.toHaveBeenCalled()
            expect(await readBatch('batch-2')).toMatchObject({
                outcome: 'running',
                txIds: [LANDED],
            })
        })

        it('Given two batches of one account at their next call, when ticks resume both, then each is signed at its own nonce and both finish', async () => {
            fakeNode()
            await recordAt([LANDED], 1)
            await recordAt([LANDED], 1, undefined, 'batch-2')
            const nonces: Optional<number>[] = []
            const signing = {
                ...deps,
                signTransaction: async (tx: UnsignedTransaction) => {
                    const signed = await signAsSender(tx)
                    nonces.push(
                        parseTransaction(bytesToHex(signed.bytes)).nonce,
                    )
                    return signed
                },
            }

            await resumeEthereumCallBatches(ctx, ETHEREUM, signing)
            await resumeEthereumCallBatches(ctx, ETHEREUM, signing)

            expect(nonces).toEqual([0, 1])
            expect(await readBatch('batch-1')).toMatchObject({
                outcome: 'confirmed',
            })
            expect(await readBatch('batch-2')).toMatchObject({
                outcome: 'confirmed',
            })
        })

        describe('while another batch of the account holds unsent bytes', () => {
            const signApprove = async () => {
                const { first } = await prepareEthereumCallBatch(
                    ctx,
                    ETHEREUM,
                    { from: SENDER, calls: [APPROVE] },
                )
                return signAsSender(first)
            }
            const recordHolder = (signed: SignedTransaction) =>
                recordAt([signed.id], 0, bytesToHex(signed.bytes))

            it('Given those bytes are at the nonce a call would get, when the call is reached, then it is not signed until they are sent, and both batches finish', async () => {
                const node = fakeNode()
                const signTransaction = vi.fn(signAsSender)
                const signing = { ...deps, signTransaction }
                const held = await signApprove()
                await recordHolder(held)
                const waiting = await recordAt(
                    [LANDED],
                    1,
                    undefined,
                    'batch-2',
                )

                await runEthereumCallBatch(ctx, ETHEREUM, waiting, signing)

                expect(signTransaction).not.toHaveBeenCalled()
                expect(await readBatch('batch-2')).toMatchObject({
                    outcome: 'running',
                    txIds: [LANDED],
                    signedRaw: null,
                })

                for (let tick = 0; tick < 3; tick++) {
                    await resumeEthereumCallBatches(ctx, ETHEREUM, signing)
                }

                expect(node.events[0]).toBe(`send:${held.id}`)
                expect(node.sentCount()).toBe(3)
                expect(await readBatch()).toMatchObject({
                    outcome: 'confirmed',
                })
                expect(await readBatch('batch-2')).toMatchObject({
                    outcome: 'confirmed',
                })
            })

            it('Given the batch holding them fails, when the waiting batch is resumed, then it goes on', async () => {
                const node = fakeNode()
                const holder = await recordHolder(await signApprove())
                const waiting = await recordAt(
                    [LANDED],
                    1,
                    undefined,
                    'batch-2',
                )
                await runEthereumCallBatch(ctx, ETHEREUM, waiting, deps)
                expect(node.sentCount()).toBe(0)
                await updateTransactionBatch({
                    ...holder,
                    expected: holder,
                    outcome: 'failed',
                })

                await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

                expect(await readBatch('batch-2')).toMatchObject({
                    outcome: 'confirmed',
                })
                expect(node.sentCount()).toBe(1)
            })

            it('Given they are saved while a call is being signed, when signing returns, then the signed call is dropped unsent and its batch stays running', async () => {
                const node = fakeNode()
                const waiting = await recordAt(
                    [LANDED],
                    1,
                    undefined,
                    'batch-2',
                )

                await runEthereumCallBatch(ctx, ETHEREUM, waiting, {
                    ...deps,
                    signTransaction: async tx => {
                        await recordHolder(await signApprove())
                        return signAsSender(tx)
                    },
                })

                expect(await readBatch('batch-2')).toMatchObject({
                    outcome: 'running',
                    txIds: [LANDED],
                    signedRaw: null,
                })
                expect(node.sentCount()).toBe(0)
            })
        })

        it('Given a recorded approval with its bytes that the ledger never saw, when it resumes, then those bytes are sent rather than a new transaction', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            await recordAt([signed.id], 0, bytesToHex(signed.bytes))

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect((await readBatch()).txIds[0]).toBe(signed.id)
            expect(node.events[0]).toBe(`send:${signed.id}`)
        })

        it('Given the reconciler wrote the approval off as dropped, when it resumes, then the batch fails rather than sending it again', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            const attemptId = await recordSubmissionAttempt({
                scope: MAINNET,
                txIds: [signed.id],
                flow: 'batch',
                sender: SENDER,
            })
            await resolveSubmissionAttempt({ id: attemptId, status: 'failed' })
            await recordAt([signed.id], 0, bytesToHex(signed.bytes))

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect(await readBatch()).toMatchObject({
                outcome: 'failed',
                position: 0,
            })
            expect(node.sentCount()).toBe(0)
        })

        it('Given the approval is confirming and the node no longer knows it, when it resumes, then the same bytes are sent again rather than the batch failing', async () => {
            const node = fakeNode()
            const signed = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            const attemptId = await recordSubmissionAttempt({
                scope: MAINNET,
                txIds: [signed.id],
                flow: 'batch',
                sender: SENDER,
            })
            await setOpenSubmissionStatus({
                id: attemptId,
                status: 'confirming',
            })
            await recordAt([signed.id], 0, bytesToHex(signed.bytes))

            await resumeEthereumCallBatches(ctx, ETHEREUM, deps)

            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
            expect(node.events[0]).toBe(`send:${signed.id}`)
        })

        it('Given a resume handed a row read before an earlier run finished the batch, when it runs, then it sends nothing and leaves the row settled', async () => {
            const node = fakeNode()
            const stale = await recordAt([])
            await runEthereumCallBatch(ctx, ETHEREUM, stale, deps)
            const settledRow = await readBatch()
            expect(settledRow).toMatchObject({ outcome: 'confirmed' })
            const sends = node.sentCount()

            const result = await runEthereumCallBatch(
                ctx,
                ETHEREUM,
                stale,
                deps,
            )

            expect(result).toEqual(settledRow)
            expect(await readBatch()).toEqual(settledRow)
            expect(node.sentCount()).toBe(sends)
        })

        it('Given a resume handed a row behind the one in the database, when it runs, then it carries on from the database row', async () => {
            const node = fakeNode()
            const stale = await recordAt([])
            const approval = await signAsSender(
                (
                    await prepareEthereumCallBatch(ctx, ETHEREUM, {
                        from: SENDER,
                        calls: [APPROVE],
                    })
                ).first,
            )
            // An earlier run landed the approval and moved on after `stale` was read.
            node.sent.set(approval.id as Hex, '0x')
            await updateTransactionBatch({
                id: stale.id,
                expected: stale,
                txIds: [approval.id],
                signedRaw: null,
                position: 1,
                outcome: 'running',
            })

            await runEthereumCallBatch(ctx, ETHEREUM, stale, deps)

            const batch = await readBatch()
            expect(batch).toMatchObject({ outcome: 'confirmed', position: 1 })
            expect(batch.txIds[0]).toBe(approval.id)
            expect(node.sentCount()).toBe(1)
        })

        it('Given two ticks resume at once, when the batch runs, then each call is sent once', async () => {
            const node = fakeNode()
            await recordAt([])

            await Promise.all([
                resumeEthereumCallBatches(ctx, ETHEREUM, deps),
                resumeEthereumCallBatches(ctx, ETHEREUM, deps),
            ])
            await settled()

            expect(node.sentCount()).toBe(2)
        })

        it('Given the wallet has since moved to another network, when the batch resumes, then it still runs on its own', async () => {
            const node = fakeNode()
            await recordAt([])
            const onSepolia = {
                ...ctx,
                getScope: () => ({ chainId: 'ethereum', networkId: 'sepolia' }),
            }

            const batch = await runEthereumCallBatch(
                onSepolia,
                ETHEREUM,
                await readBatch(),
                deps,
            )

            expect(batch).toMatchObject({ outcome: 'confirmed' })
            expect(node.sentCount()).toBe(2)
        })

        it('Given a batch approved more than a day ago with a token transfer still to run, when it resumes, then it fails there and the transfer is never signed', async () => {
            const node = fakeNode()
            const signTransaction = vi.fn(signAsSender)
            const transfer = {
                to: TOKEN,
                value: '0',
                data: encodeFunctionData({
                    abi: erc20Abi,
                    functionName: 'transfer',
                    args: [ROUTER, 1_000_000n],
                }),
            }
            const approvedAt = Date.now() - REVIEW_APPROVAL_TTL_MS - 1
            vi.spyOn(Date, 'now').mockReturnValueOnce(approvedAt)
            const recorded = await recordTransactionBatch({
                scope: MAINNET,
                sender: SENDER,
                batchId: 'batch-1',
                approvalToken: APPROVAL.token,
                payload: { ...PAYLOAD, calls: [PAYLOAD.calls[0], transfer] },
                txIds: [`0x${'aa'.repeat(32)}`],
            })
            await updateTransactionBatch({
                id: recorded.id,
                expected: recorded,
                txIds: recorded.txIds,
                signedRaw: null,
                position: 1,
                outcome: 'running',
            })

            await resumeEthereumCallBatches(ctx, ETHEREUM, {
                ...deps,
                signTransaction,
            })

            expect(await readBatch()).toMatchObject({
                outcome: 'failed',
                position: 1,
            })
            expect(signTransaction).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
        })
    })

    describe('across extension contexts', () => {
        const SECOND_REALM_RPC_URL = 'https://second-context.rpc.test/'
        const heldLocks = new Set<string>()
        let realmB: typeof import('../executor')
        let depsB: CallBatchExecutorDeps
        const ctxB = {
            ...ctx,
            getEndpoints: () => ({ mainnet: [SECOND_REALM_RPC_URL] }),
            timeouts: { readMs: 10_000, submitMs: 10_000 },
        }

        const recordFirstSigned = async (position: number) => {
            const prepared = await prepareEthereumCallBatch(ctx, ETHEREUM, {
                from: SENDER,
                calls: [APPROVE, SWAP],
            })
            const first = await signAsSender(prepared.first)
            const row = await recordTransactionBatch({
                scope: MAINNET,
                sender: SENDER,
                batchId: 'batch-1',
                approvalToken: APPROVAL.token,
                payload: PAYLOAD,
                txIds: [first.id],
                signedRaw: bytesToHex(first.bytes),
            })
            if (position === 0) return { first, row }
            const advanced = {
                txIds: [first.id],
                signedRaw: null,
                position,
                outcome: 'running' as const,
            }
            await updateTransactionBatch({
                id: row.id,
                expected: row,
                ...advanced,
            })
            return { first, row: { ...row, ...advanced } }
        }

        beforeEach(async () => {
            heldLocks.clear()
            // Web Locks are shared by every context of an extension origin;
            // this fake grants a name to one holder and refuses it to the rest.
            vi.stubGlobal('navigator', {
                locks: {
                    request: async (
                        name: string,
                        _options: unknown,
                        callback: (lock: unknown) => Promise<unknown>,
                    ) => {
                        if (heldLocks.has(name)) return callback(null)
                        heldLocks.add(name)
                        try {
                            return await callback({ name })
                        } finally {
                            heldLocks.delete(name)
                        }
                    },
                },
            })
            // A second module instance is a second JS realm: its own
            // in-memory guard, over the one database.
            vi.resetModules()
            const database = await import('@perawallet/wallet-core-database')
            await database.initializeDatabase({
                getDatabase: async () => db,
            } as unknown as Parameters<typeof initializeDatabase>[0])
            realmB = await import('../executor')
            depsB = { ...deps, confirmationTimeoutMs: 10_000 }
        })

        afterEach(() => {
            vi.unstubAllGlobals()
        })

        it('Given another context is still waiting on the first call receipt, when this one runs the batch to its end, then the second call is signed and sent once and the late context changes nothing', async () => {
            const node = fakeNode({
                rpcUrls: [TEST_RPC_URL, SECOND_REALM_RPC_URL],
            })
            const hold = node.holdReceipts(SECOND_REALM_RPC_URL)
            const { first, row } = await recordFirstSigned(0)
            node.sent.set(first.id as Hex, bytesToHex(first.bytes))
            const signTransaction = vi.fn(signAsSender)
            const late = realmB.runEthereumCallBatch(ctxB, ETHEREUM, row, {
                ...depsB,
                signTransaction,
            })
            await vi.waitFor(() => expect(hold.isWaiting()).toBe(true))

            await runEthereumCallBatch(ctx, ETHEREUM, row, {
                ...deps,
                signTransaction,
            })
            const leftByFirst = await readBatch()
            hold.release()
            await late

            expect(leftByFirst).toMatchObject({
                outcome: 'confirmed',
                position: 1,
            })
            expect(await readBatch()).toEqual(leftByFirst)
            expect(signTransaction).toHaveBeenCalledOnce()
            expect(node.sentCount()).toBe(1)
        })

        it('Given two contexts wait on the first call receipt and one advances the row and is mid-signing, when the other is released, then it carries on to the same position but signs nothing', async () => {
            const node = fakeNode({
                rpcUrls: [TEST_RPC_URL, SECOND_REALM_RPC_URL],
            })
            const holdA = node.holdReceipts(TEST_RPC_URL)
            const holdB = node.holdReceipts(SECOND_REALM_RPC_URL)
            const { first, row } = await recordFirstSigned(0)
            node.sent.set(first.id as Hex, bytesToHex(first.bytes))
            let releaseSigning: () => void = () => {}
            const signing = new Promise<void>(resolve => {
                releaseSigning = resolve
            })
            const signTransaction = vi.fn(
                async (...args: Parameters<typeof signAsSender>) => {
                    await signing
                    return signAsSender(...args)
                },
            )
            const runA = runEthereumCallBatch(ctx, ETHEREUM, row, {
                ...deps,
                signTransaction,
            })
            const runB = realmB.runEthereumCallBatch(ctxB, ETHEREUM, row, {
                ...depsB,
                signTransaction,
            })
            await vi.waitFor(() => {
                expect(holdA.isWaiting()).toBe(true)
                expect(holdB.isWaiting()).toBe(true)
            })

            // A advances to position 1 and sits inside signing, holding the lock.
            holdA.release()
            await vi.waitFor(() => expect(signTransaction).toHaveBeenCalled())
            // B's advance writes the state A already wrote, so it is not refused.
            holdB.release()
            await runB
            releaseSigning()
            await runA

            expect(signTransaction).toHaveBeenCalledOnce()
            expect(node.sentCount()).toBe(1)
            expect(await readBatch()).toMatchObject({
                outcome: 'confirmed',
                position: 1,
            })
        })

        it('Given another context is signing the next call, when this one reaches it, then it signs nothing and the call is signed and sent once', async () => {
            const node = fakeNode({
                rpcUrls: [TEST_RPC_URL, SECOND_REALM_RPC_URL],
            })
            const { first, row } = await recordFirstSigned(1)
            node.sent.set(first.id as Hex, bytesToHex(first.bytes))
            let releaseSigning: () => void = () => {}
            const signing = new Promise<void>(resolve => {
                releaseSigning = resolve
            })
            const signTransaction = vi.fn(
                async (...args: Parameters<typeof signAsSender>) => {
                    await signing
                    return signAsSender(...args)
                },
            )
            const signedByOther = runEthereumCallBatch(ctx, ETHEREUM, row, {
                ...deps,
                signTransaction,
            })
            await vi.waitFor(() => expect(signTransaction).toHaveBeenCalled())

            await realmB.runEthereumCallBatch(ctxB, ETHEREUM, row, {
                ...depsB,
                signTransaction,
            })
            releaseSigning()
            await signedByOther

            expect(signTransaction).toHaveBeenCalledOnce()
            expect(node.sentCount()).toBe(1)
            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
        })

        it('Given this context waits on the app unlock while another signs the call, when it is unlocked, then it signs nothing', async () => {
            const node = fakeNode({
                rpcUrls: [TEST_RPC_URL, SECOND_REALM_RPC_URL],
            })
            const { first, row } = await recordFirstSigned(1)
            node.sent.set(first.id as Hex, bytesToHex(first.bytes))
            let unlock: () => void = () => {}
            const unlocked = new Promise<void>(resolve => {
                unlock = resolve
            })
            const whenUnlocked = vi.fn(() => unlocked)
            const signTransaction = vi.fn(signAsSender)
            const waiting = realmB.runEthereumCallBatch(ctxB, ETHEREUM, row, {
                ...depsB,
                whenUnlocked,
                signTransaction,
            })
            await vi.waitFor(() => expect(whenUnlocked).toHaveBeenCalled())

            await runEthereumCallBatch(ctx, ETHEREUM, row, {
                ...deps,
                signTransaction,
            })
            unlock()
            await waiting

            expect(signTransaction).toHaveBeenCalledOnce()
            expect(node.sentCount()).toBe(1)
            expect(await readBatch()).toMatchObject({ outcome: 'confirmed' })
        })

        it('Given another context saved the next call while this one waited on a receipt, when this one finishes waiting, then the saved hash and bytes are not erased', async () => {
            const node = fakeNode({
                rpcUrls: [TEST_RPC_URL, SECOND_REALM_RPC_URL],
            })
            const hold = node.holdReceipts(SECOND_REALM_RPC_URL)
            const { first, row } = await recordFirstSigned(0)
            node.sent.set(first.id as Hex, bytesToHex(first.bytes))
            const signTransaction = vi.fn(signAsSender)
            const late = realmB.runEthereumCallBatch(ctxB, ETHEREUM, row, {
                ...depsB,
                signTransaction,
            })
            await vi.waitFor(() => expect(hold.isWaiting()).toBe(true))
            const nextHash = `0x${'bb'.repeat(32)}`
            const nextBytes = `0x${'cc'.repeat(40)}`
            await updateTransactionBatch({
                id: row.id,
                expected: row,
                txIds: [first.id, nextHash],
                signedRaw: nextBytes,
                position: 1,
                outcome: 'running',
            })

            hold.release()
            await late

            expect(await readBatch()).toMatchObject({
                txIds: [first.id, nextHash],
                signedRaw: nextBytes,
                position: 1,
                outcome: 'running',
            })
            expect(signTransaction).not.toHaveBeenCalled()
            expect(node.sentCount()).toBe(0)
        })
    })
})
