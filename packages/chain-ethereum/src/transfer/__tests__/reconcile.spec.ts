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
    vi,
} from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import {
    encodeAbiParameters,
    encodeEventTopics,
    erc20Abi,
    erc721Abi,
    getAddress,
    hexToBytes,
    keccak256,
    type Hex,
    type RpcTransaction,
    type RpcTransactionReceipt,
} from 'viem'
import { Decimal } from 'decimal.js'
import {
    i18nKey,
    type ChainScope,
    type TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import {
    getSubmissionAttemptsWithHistoryEntry,
    recordSubmissionAttempt,
    resolveSubmissionAttempt,
    SubmissionAttemptsSchema,
} from '@perawallet/wallet-core-signing'
import {
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    EvmRpcErrorFixture,
    evmRpcHandlers,
    evmRpcTransaction,
    evmTransactionReceipt,
    type EvmRpcFixtures,
} from '../../blockchain/msw-handlers'
import {
    createEvmClient,
    createEvmNodeClients,
} from '../../blockchain/utils/createEvmClient'
import { TEST_RPC_URL, testChainContext } from '../../__tests__/context'
import {
    SENDER,
    VIEM_TRANSFER_NONCE_0,
    VIEM_TRANSFER_NONCE_2,
} from '../../signing/__tests__/fixtures'
import { allocateEthereumNonce } from '../nonce-pool'
import {
    createTokenSightings,
    type TokenSightings,
} from '../../accounts/token-detection'
import {
    ABSENCE_RUN_MAX_GAP_MS,
    DROPPED_ABSENCE_PASSES,
    DROPPED_ABSENCE_SPAN_MS,
    DROPPED_GRACE_MS,
    DROPPED_UNREACHABLE_AFTER_MS,
    makeProbeFailuresDue,
    PROBE_BACKOFF_BASE_MS,
    PROBE_BACKOFF_MAX_MS,
    PROBE_FAILURE_ESCALATION_STREAK,
    reconcileEthereumSubmissions,
    type ProbeFailureStreaks,
    type AbsenceSightings,
    type ProbeRotation,
    type SubmissionSettledHandlers,
} from '../reconcile'
import { ETHEREUM, evmChainOf } from '../../__tests__/evm-chains'
import { findEvmNonceGap } from '../replacement'
import { submitAndRecordEthereumTransactions } from '../submission'
import {
    clearPredictions,
    rememberPrediction,
} from '../../simulation/predictions'
import type { EvmTransactionSimulation } from '../../simulation/types'

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const HASH = `0x${'ab'.repeat(32)}` as Hex
const REAL_HASH = keccak256(VIEM_TRANSFER_NONCE_0)
const HELD_BY_NODE = { blockNumber: null } as unknown as RpcTransaction

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const getClient = (scope: ChainScope) =>
    createEvmClient(scope, testChainContext(), ETHEREUM)
const getNodeClients = (scope: ChainScope) =>
    createEvmNodeClients(scope, testChainContext(), ETHEREUM)

const settleHandlers: SubmissionSettledHandlers = new Map()
const probeFailures: ProbeFailureStreaks = new Map()
const probeRotation: ProbeRotation = new Set()
const absences: AbsenceSightings = new Map()

// Keyed by block tag: `latest` is the mined count, `pending` the pool's.
// `head` is the chain's block number; the default is deep enough for a receipt
// at block 1 to be final on any chain in the table.
const node = (
    responses: EvmRpcFixtures['responses'] & {
        latest?: number
        head?: number
    } = {},
) => {
    const { latest = 0, head = 1_000, ...rest } = responses
    server.use(
        ...evmRpcHandlers({
            rpcUrl: TEST_RPC_URL,
            responses: {
                eth_blockNumber: `0x${head.toString(16)}`,
                eth_getTransactionCount: params =>
                    `0x${(params[1] === 'latest' ? latest : 0).toString(16)}`,
                ...rest,
            },
        }),
    )
}

describe('reconcileEthereumSubmissions', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        vi.useRealTimers()
        settleHandlers.clear()
        probeFailures.clear()
        probeRotation.clear()
        absences.clear()
        teardown()
    })

    const record = (
        overrides: Partial<Parameters<typeof recordSubmissionAttempt>[0]> = {},
    ) =>
        recordSubmissionAttempt({
            db,
            scope: SCOPE,
            txIds: [HASH],
            flow: 'pipeline',
            sender: SENDER,
            nonce: 0,
            ...overrides,
        })

    const reconcile = (ledgerDb = db, chain = ETHEREUM) => {
        const context = testChainContext({ chain })
        return reconcileEthereumSubmissions({
            chain,
            settleHandlers,
            probeFailures,
            probeRotation,
            absences,
            getClient: scope => createEvmClient(scope, context, chain),
            getNodeClients: scope =>
                createEvmNodeClients(scope, context, chain),
            db: ledgerDb,
        })
    }
    const statuses = async () =>
        (await db.select().from(SubmissionAttemptsSchema).all()).map(
            row => row.status,
        )
    const pastGraceWindow = () =>
        vi.setSystemTime(Date.now() + DROPPED_GRACE_MS + 1)
    const ABSENCE_STEP_MS = Math.ceil(
        DROPPED_ABSENCE_SPAN_MS / (DROPPED_ABSENCE_PASSES - 1),
    )
    // Passes spread so that the next one after `count` spans the absence window.
    const spacedPasses = async (count: number, run = () => reconcile()) => {
        for (let pass = 0; pass < count; pass++) {
            await run()
            vi.setSystemTime(Date.now() + ABSENCE_STEP_MS)
        }
    }
    // The passes before the one whose not-found settles a dropped row.
    const missOnNode = () => spacedPasses(DROPPED_ABSENCE_PASSES - 1)
    const failedProbeCounts = () =>
        [...probeFailures.values()].map(({ failedProbes }) => failedProbes)

    it('confirms a row whose transaction has a success receipt', async () => {
        await record()
        node({
            eth_getTransactionReceipt: evmTransactionReceipt({
                transactionHash: HASH,
            }),
        })

        await expect(reconcile()).resolves.toEqual({
            probed: 1,
            confirmed: 1,
            progressed: 0,
            failed: 0,
        })
        expect(await statuses()).toEqual(['confirmed'])
    })

    describe('the outcome History shows until the backend lists the send', () => {
        const HISTORY_ENTRY = {
            summary: {
                kind: 'contract-call' as const,
                title: { key: i18nKey('transactions.list_item.app_call') },
                direction: 'none' as const,
                icon: 'contract-call' as const,
            },
            chainData: { family: 'evm' as const },
            fee: new Decimal('46000000000000'),
        }
        const entry = async () =>
            (
                await getSubmissionAttemptsWithHistoryEntry({
                    db,
                    scope: SCOPE,
                })
            )[0]!.historyEntry

        it('records the fee the receipt charged and its block once mined', async () => {
            await record({ historyEntry: HISTORY_ENTRY })
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    blockNumber: '0x2a',
                }),
            })

            await reconcile()

            const { chargedFee, blockNumber, fee } = await entry()
            // 21,000 gas at 1 gwei.
            expect(chargedFee!.toFixed()).toBe('21000000000000')
            expect(blockNumber).toBe(42)
            expect(fee!.toFixed()).toBe('46000000000000')
        })

        it("adds an OP-stack receipt's L1 data fee", async () => {
            await record({ historyEntry: HISTORY_ENTRY })
            node({
                eth_getTransactionReceipt: {
                    ...evmTransactionReceipt({ transactionHash: HASH }),
                    l1Fee: '0x2540be400',
                } as RpcTransactionReceipt,
            })

            await reconcile()

            expect((await entry()).chargedFee!.toFixed()).toBe('21010000000000')
        })

        it('records what a reverted transaction was charged, as it landed and paid gas', async () => {
            await record({ historyEntry: HISTORY_ENTRY })
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    status: '0x0',
                    blockNumber: '0x2a',
                }),
            })

            await reconcile()

            expect(await statuses()).toEqual(['failed'])
            const { chargedFee, blockNumber } = await entry()
            expect(chargedFee!.toFixed()).toBe('21000000000000')
            expect(blockNumber).toBe(42)
        })

        it('settles a receipt that leaves out its gas price, keeping the max fee', async () => {
            await record({ historyEntry: HISTORY_ENTRY })
            const { effectiveGasPrice: _price, ...withoutPrice } =
                evmTransactionReceipt({ transactionHash: HASH })
            node({
                eth_getTransactionReceipt:
                    withoutPrice as RpcTransactionReceipt,
            })

            await reconcile()

            expect(await statuses()).toEqual(['confirmed'])
            expect((await entry()).chargedFee).toBeUndefined()
        })

        it('records nothing while the transaction is unmined', async () => {
            await record({ historyEntry: HISTORY_ENTRY })
            node({
                eth_getTransactionReceipt: null,
                eth_getTransactionByHash: HELD_BY_NODE,
            })

            await reconcile()

            expect((await entry()).chargedFee).toBeUndefined()
        })
    })

    it('fails a row whose transaction reverted', async () => {
        await record()
        node({
            eth_getTransactionReceipt: evmTransactionReceipt({
                transactionHash: HASH,
                status: '0x0',
            }),
        })

        await expect(reconcile()).resolves.toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 1,
        })
        expect(await statuses()).toEqual(['failed'])
    })

    it('marks a row replaced when its nonce was mined under another hash, and tells the flow it failed', async () => {
        const handler = vi.fn()
        settleHandlers.set('pipeline', handler)
        await record({ txIds: [HASH, `0x${'cd'.repeat(32)}`] })
        node({ latest: 1 })
        await missOnNode()

        await expect(reconcile()).resolves.toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 1,
        })
        expect(await statuses()).toEqual(['replaced'])
        expect(handler).toHaveBeenCalledWith(
            [HASH, `0x${'cd'.repeat(32)}`],
            'mainnet',
            'failed',
        )
    })

    it('confirms a mined row whose receipt and transaction one pass missed on a node behind the one that counted its nonce', async () => {
        await record()
        node({ latest: 1 })
        await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        expect(await statuses()).toEqual(['submitted'])

        node({
            latest: 1,
            eth_getTransactionReceipt: evmTransactionReceipt({
                transactionHash: HASH,
            }),
        })
        await reconcile()

        expect(await statuses()).toEqual(['confirmed'])
    })

    it('counts misses from before the nonce was mined toward a drop, not a replacement', async () => {
        await record()
        node()
        pastGraceWindow()
        await missOnNode()
        node({ latest: 1 })

        await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        expect(await statuses()).toEqual(['submitted'])
    })

    it('does not call a row replaced while the node still holds its hash', async () => {
        await record()
        node({ latest: 1, eth_getTransactionByHash: HELD_BY_NODE })

        await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        expect(await statuses()).toEqual(['submitted'])
    })

    it('leaves a row open while the node still holds the transaction', async () => {
        await record()
        node({ eth_getTransactionByHash: HELD_BY_NODE })
        pastGraceWindow()

        await expect(reconcile()).resolves.toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        expect(await statuses()).toEqual(['submitted'])
    })

    it('does not treat a transaction the node has not surfaced yet as dropped inside the grace window', async () => {
        await record()
        node()

        await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        expect(await statuses()).toEqual(['submitted'])
    })

    it('fails a row the node has missed on enough passes in a row, with no further grace window', async () => {
        await record()
        node()
        pastGraceWindow()

        await missOnNode()
        expect(await statuses()).toEqual(['submitted'])
        await expect(reconcile()).resolves.toMatchObject({ failed: 1 })
        expect(await statuses()).toEqual(['failed'])
    })

    it('keeps a row open while its misses come back to back, short of the absence window', async () => {
        await record()
        node()
        pastGraceWindow()

        for (let pass = 0; pass < 3 * DROPPED_ABSENCE_PASSES; pass++) {
            await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        }
        expect(await statuses()).toEqual(['submitted'])
    })

    it('starts the run over after a pause longer than a backed-off probe', async () => {
        await record()
        node()
        pastGraceWindow()
        await reconcile()
        vi.setSystemTime(Date.now() + ABSENCE_RUN_MAX_GAP_MS + 1)

        await missOnNode()
        expect(await statuses()).toEqual(['submitted'])
        await expect(reconcile()).resolves.toMatchObject({ failed: 1 })
    })

    it('starts the count over once the node holds the transaction again', async () => {
        await record()
        node()
        pastGraceWindow()
        await missOnNode()
        node({ eth_getTransactionByHash: HELD_BY_NODE })
        await reconcile()
        node()
        await missOnNode()

        expect(await statuses()).toEqual(['submitted'])
    })

    it('keeps a row open while a pool holds a transaction at its nonce', async () => {
        await record()
        node({
            eth_getTransactionCount: params =>
                params[1] === 'latest' ? '0x0' : '0x1',
        })
        pastGraceWindow()
        await missOnNode()

        await expect(reconcile()).resolves.toMatchObject({ failed: 0 })
        expect(await statuses()).toEqual(['submitted'])
    })

    describe('with a fallback URL', () => {
        const FIRST_RPC = 'https://first.rpc.test/'
        const context = {
            ...testChainContext(),
            getEndpoints: () => ({ mainnet: [FIRST_RPC, TEST_RPC_URL] }),
        }
        const reconcileTwoUrls = () =>
            reconcileEthereumSubmissions({
                chain: ETHEREUM,
                settleHandlers,
                probeFailures,
                probeRotation,
                absences,
                getClient: scope => createEvmClient(scope, context, ETHEREUM),
                getNodeClients: scope =>
                    createEvmNodeClients(scope, context, ETHEREUM),
                db,
            })
        const firstNode = (responses: EvmRpcFixtures['responses'] = {}) =>
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: FIRST_RPC,
                    responses: {
                        eth_blockNumber: '0x3e8',
                        eth_getTransactionCount: '0x0',
                        ...responses,
                    },
                }),
            )
        const rateLimit = (url: string) =>
            server.use(
                http.post(url, () => new HttpResponse(null, { status: 429 })),
            )
        const nextNonce = () =>
            allocateEthereumNonce({
                client: createEvmClient(SCOPE, context, ETHEREUM),
                scope: SCOPE,
                sender: SENDER,
                db,
            })

        it('keeps a row open while only the fallback, which the broadcast failed over to, holds its transaction', async () => {
            await record()
            firstNode()
            node({ eth_getTransactionByHash: HELD_BY_NODE })
            pastGraceWindow()

            await spacedPasses(3 * DROPPED_ABSENCE_PASSES, reconcileTwoUrls)

            expect(await statuses()).toEqual(['submitted'])
        })

        it('fails a row once every URL has missed it across the absence window', async () => {
            await record()
            firstNode()
            node()
            pastGraceWindow()

            await spacedPasses(DROPPED_ABSENCE_PASSES - 1, reconcileTwoUrls)
            expect(await statuses()).toEqual(['submitted'])
            await expect(reconcileTwoUrls()).resolves.toMatchObject({
                failed: 1,
            })
        })

        it.each([
            ['the first URL', FIRST_RPC],
            ['the fallback', TEST_RPC_URL],
        ])(
            'keeps a row open, its nonce held, while %s cannot answer',
            async (_, down) => {
                await record()
                firstNode()
                node()
                rateLimit(down)

                for (let pass = 0; pass < 2 * DROPPED_ABSENCE_PASSES; pass++) {
                    vi.setSystemTime(Date.now() + PROBE_BACKOFF_MAX_MS + 1)
                    pastGraceWindow()
                    await expect(reconcileTwoUrls()).resolves.toMatchObject({
                        failed: 0,
                    })
                }

                expect(await statuses()).toEqual(['submitted'])
                await expect(nextNonce()).resolves.toBe(1)
            },
        )

        it('fails a row on the URLs that answer once it has been open past the unreachable cap', async () => {
            await record()
            firstNode()
            rateLimit(TEST_RPC_URL)
            vi.setSystemTime(Date.now() + DROPPED_UNREACHABLE_AFTER_MS + 1)

            await spacedPasses(DROPPED_ABSENCE_PASSES - 1, reconcileTwoUrls)
            await expect(reconcileTwoUrls()).resolves.toMatchObject({
                failed: 1,
            })
            await expect(nextNonce()).resolves.toBe(0)
        })

        it('keeps a row open past the unreachable cap while no URL answers', async () => {
            await record()
            const refused = {
                eth_getTransactionByHash: new EvmRpcErrorFixture(
                    -32_601,
                    'method not found',
                ),
            }
            firstNode(refused)
            node(refused)
            vi.setSystemTime(Date.now() + DROPPED_UNREACHABLE_AFTER_MS + 1)

            for (let pass = 0; pass < 2 * DROPPED_ABSENCE_PASSES; pass++) {
                vi.setSystemTime(Date.now() + PROBE_BACKOFF_MAX_MS + 1)
                await expect(reconcileTwoUrls()).resolves.toMatchObject({
                    failed: 0,
                })
            }
            expect(await statuses()).toEqual(['submitted'])
        })
    })

    it.each([
        ['a 500', 500],
        ['a rate limit', 429],
    ])('leaves the row open and counts nothing on %s', async (_, status) => {
        await record()
        server.use(
            http.post(TEST_RPC_URL, () => new HttpResponse(null, { status })),
        )
        pastGraceWindow()

        await expect(reconcile()).resolves.toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        expect(await statuses()).toEqual(['submitted'])
    })

    it('reads only Ethereum rows', async () => {
        await record({
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            txIds: ['ALGOTX'],
        })
        const unused = vi.fn(getClient)
        const unusedNodes = vi.fn(getNodeClients)

        await expect(
            reconcileEthereumSubmissions({
                chain: ETHEREUM,
                settleHandlers,
                probeFailures,
                probeRotation,
                absences,
                getClient: unused,
                getNodeClients: unusedNodes,
                db,
            }),
        ).resolves.toEqual({
            probed: 0,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        expect(unused).not.toHaveBeenCalled()
        expect(unusedNodes).not.toHaveBeenCalled()
    })

    it('fails a dropped send under a later open one, which then names the dropped nonce as its gap', async () => {
        await record({ txIds: [HASH], nonce: 1 })
        const stuck = keccak256(VIEM_TRANSFER_NONCE_2)
        await record({ txIds: [stuck], nonce: 2 })
        node({
            latest: 1,
            eth_getTransactionByHash: params =>
                params[0] === stuck ? HELD_BY_NODE : null,
        })
        pastGraceWindow()
        await missOnNode()

        await expect(reconcile()).resolves.toMatchObject({ failed: 1 })
        expect(await statuses()).toEqual(['failed', 'submitted'])
        server.use(
            ...evmRpcHandlers({
                rpcUrl: TEST_RPC_URL,
                responses: { eth_getTransactionCount: '0x1' },
            }),
        )
        await expect(
            findEvmNonceGap(
                testChainContext(),
                ETHEREUM,
                { rawTransaction: VIEM_TRANSFER_NONCE_2 },
                { scope: SCOPE },
                db,
            ),
        ).resolves.toBe(1)
    })

    it('lets the next send fill the nonce of a dropped one, and settles that send', async () => {
        await record({ txIds: [HASH] })
        node()
        pastGraceWindow()
        await missOnNode()
        await reconcile()
        const allocate = () =>
            allocateEthereumNonce({
                client: getClient(SCOPE),
                scope: SCOPE,
                sender: SENDER,
                db,
            })

        await expect(allocate()).resolves.toBe(0)

        await submitAndRecordEthereumTransactions({
            client: getClient(SCOPE),
            chain: ETHEREUM,
            scope: SCOPE,
            signedTransactions: [hexToBytes(VIEM_TRANSFER_NONCE_0)],
            flow: 'pipeline',
            historyEntries: [],
            db,
        })
        await expect(allocate()).resolves.toBe(1)
        node({
            eth_getTransactionReceipt: evmTransactionReceipt({
                transactionHash: REAL_HASH,
            }),
        })

        await expect(reconcile()).resolves.toMatchObject({ confirmed: 1 })
        expect(await statuses()).toEqual(['failed', 'confirmed'])
    })

    describe('the amounts a recorded send shows before it lands', () => {
        const CALL_SUMMARY = {
            kind: 'contract-call' as const,
            title: { key: i18nKey('transactions.list_item.app_call') },
            direction: 'none' as const,
            icon: 'contract-call' as const,
        }
        const PREDICTED: EvmTransactionSimulation = {
            status: 'success',
            blockNumber: 1,
            approvalChanges: [],
            assetChanges: [
                {
                    assetId: 'native',
                    standard: 'native',
                    amount: new Decimal('-1000000000000000000'),
                },
            ],
        }
        // The fixture's own call: 1 ETH to 0x7099…79C8 with no calldata.
        const SIGNED_CALL = {
            from: SENDER,
            to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
            value: new Decimal('1000000000000000000'),
            data: '0x' as const,
        }
        const submit = (summary: TransactionSummary) =>
            submitAndRecordEthereumTransactions({
                client: getClient(SCOPE),
                chain: ETHEREUM,
                scope: SCOPE,
                signedTransactions: [hexToBytes(VIEM_TRANSFER_NONCE_0)],
                flow: 'pipeline',
                historyEntries: [{ summary, chainData: { family: 'evm' } }],
                db,
            })
        const recordedEntry = async () =>
            (
                await getSubmissionAttemptsWithHistoryEntry({
                    db,
                    scope: SCOPE,
                })
            )[0]!.historyEntry

        afterEach(() => clearPredictions())

        it("records the review's predicted balance changes beside a call that names none, leaving its summary as decoded", async () => {
            rememberPrediction(SCOPE, SIGNED_CALL, PREDICTED)
            node()

            await submit(CALL_SUMMARY)

            const { summary, predictedBalanceChanges } = await recordedEntry()
            expect(summary.title).toEqual(CALL_SUMMARY.title)
            expect(summary.balanceChanges).toBeUndefined()
            expect(
                predictedBalanceChanges?.map(change => change.value.toFixed()),
            ).toEqual(['-1000000000000000000'])
        })

        it('predicts everything a payable call moves, beside its own ETH amount', async () => {
            rememberPrediction(SCOPE, SIGNED_CALL, {
                ...PREDICTED,
                assetChanges: [
                    ...PREDICTED.assetChanges,
                    {
                        assetId: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8',
                        standard: 'erc20',
                        amount: new Decimal('999000000000000000'),
                    },
                ],
            })
            node()
            const amount = {
                assetRef: { chainId: SCOPE.chainId, assetId: 'native' },
                value: new Decimal('1000000000000000000'),
            }

            await submit({ ...CALL_SUMMARY, direction: 'out', amount })

            const { summary, predictedBalanceChanges } = await recordedEntry()
            expect(summary.amount?.value.toFixed()).toBe('1000000000000000000')
            expect(
                predictedBalanceChanges?.map(change => change.value.toFixed()),
            ).toEqual(['-1000000000000000000', '999000000000000000'])
        })

        it('keeps the amount a send already names', async () => {
            rememberPrediction(SCOPE, SIGNED_CALL, PREDICTED)
            node()
            const amount = {
                assetRef: { chainId: SCOPE.chainId, assetId: 'native' },
                value: new Decimal('1000000000000000000'),
            }

            await submit({ ...CALL_SUMMARY, kind: 'transfer', amount })

            const { summary, predictedBalanceChanges } = await recordedEntry()
            expect(predictedBalanceChanges).toBeUndefined()
            expect(summary.amount?.value.toFixed()).toBe('1000000000000000000')
        })

        it('records the summary as built when the review predicted nothing', async () => {
            node()

            await submit(CALL_SUMMARY)

            expect(
                (await recordedEntry()).predictedBalanceChanges,
            ).toBeUndefined()
        })
    })

    describe('a replacement at the same nonce', () => {
        const ORIGINAL = `0x${'0a'.repeat(32)}` as Hex
        const REPLACEMENT = `0x${'0b'.repeat(32)}` as Hex

        const recordPair = async () => {
            const original = await record({ txIds: [ORIGINAL] })
            vi.setSystemTime(Date.now() + 1_000)
            const replacement = await record({
                txIds: [REPLACEMENT],
                replacesAttemptId: original,
            })
            return { original, replacement }
        }

        // The nonce is mined, and only `winner` has a receipt.
        const minedAs = (winner: Hex) =>
            node({
                latest: 1,
                eth_getTransactionReceipt: params =>
                    params[0] === winner
                        ? evmTransactionReceipt({ transactionHash: winner })
                        : null,
            })

        const statusOf = async (id: string) =>
            (await db.select().from(SubmissionAttemptsSchema).all()).find(
                row => row.id === id,
            )?.status

        it('marks the original replaced and the replacement confirmed when the replacement lands', async () => {
            const { original, replacement } = await recordPair()
            minedAs(REPLACEMENT)

            await reconcile()

            expect(await statusOf(original)).toBe('replaced')
            expect(await statusOf(replacement)).toBe('confirmed')
        })

        it('marks the original confirmed and the replacement failed when the original lands', async () => {
            const handler = vi.fn()
            settleHandlers.set('pipeline', handler)
            const { original, replacement } = await recordPair()
            minedAs(ORIGINAL)

            await reconcile()

            expect(await statusOf(original)).toBe('confirmed')
            expect(await statusOf(replacement)).toBe('failed')
            expect(handler).toHaveBeenCalledWith(
                [REPLACEMENT],
                'mainnet',
                'failed',
            )
        })

        it("reads each hash's receipt once per pass, though the loser's check reads its sibling's again", async () => {
            const { original, replacement } = await recordPair()
            const receiptReads: unknown[] = []
            node({
                latest: 1,
                eth_getTransactionReceipt: params => {
                    receiptReads.push(params[0])
                    return params[0] === ORIGINAL
                        ? evmTransactionReceipt({ transactionHash: ORIGINAL })
                        : null
                },
            })

            await reconcile()

            expect(await statusOf(original)).toBe('confirmed')
            expect(await statusOf(replacement)).toBe('failed')
            expect(receiptReads.filter(hash => hash === ORIGINAL)).toHaveLength(
                1,
            )
        })

        it('fails a replacement whose original an earlier pass confirmed', async () => {
            const { original, replacement } = await recordPair()
            await resolveSubmissionAttempt({
                db,
                id: original,
                status: 'confirmed',
            })
            minedAs(ORIGINAL)

            await reconcile()

            expect(await statusOf(replacement)).toBe('failed')
        })

        it('replaces an original whose replacement an earlier pass confirmed', async () => {
            const { original, replacement } = await recordPair()
            await resolveSubmissionAttempt({
                db,
                id: replacement,
                status: 'confirmed',
            })
            minedAs(REPLACEMENT)

            await reconcile()

            expect(await statusOf(original)).toBe('replaced')
        })

        it('keeps a re-priced original open past the grace window until its nonce is mined, then marks it replaced', async () => {
            const { original, replacement } = await recordPair()
            pastGraceWindow()
            // Not mined yet; the node has evicted the original for its replacement.
            node({
                latest: 0,
                eth_getTransactionByHash: params =>
                    params[0] === REPLACEMENT ? HELD_BY_NODE : null,
            })

            await reconcile()

            expect(await statusOf(original)).toBe('submitted')
            expect(await statusOf(replacement)).toBe('submitted')

            minedAs(REPLACEMENT)
            await reconcile()

            expect(await statusOf(original)).toBe('replaced')
            expect(await statusOf(replacement)).toBe('confirmed')
        })

        it('fails a re-priced original once its replacement is dropped too, so the nonce frees up', async () => {
            const { original, replacement } = await recordPair()
            pastGraceWindow()
            // Neither is mined, and the node holds neither.
            node({ latest: 0, eth_getTransactionByHash: null })

            // The original is counted only once its replacement has failed.
            await spacedPasses(2 * DROPPED_ABSENCE_PASSES)

            expect(await statusOf(original)).toBe('failed')
            expect(await statusOf(replacement)).toBe('failed')
            await expect(
                allocateEthereumNonce({
                    client: getClient(SCOPE),
                    scope: SCOPE,
                    sender: SENDER,
                    db,
                }),
            ).resolves.toBe(0)
        })

        it('fails a replacement whose original was mined reverted and already settled failed', async () => {
            const { original, replacement } = await recordPair()
            await resolveSubmissionAttempt({
                db,
                id: original,
                status: 'failed',
            })
            node({
                latest: 1,
                eth_getTransactionReceipt: params =>
                    params[0] === ORIGINAL
                        ? evmTransactionReceipt({
                              transactionHash: ORIGINAL,
                              status: '0x0',
                          })
                        : null,
            })

            await reconcile()

            expect(await statusOf(replacement)).toBe('failed')
        })

        it('replaces an attempt whose nonce another wallet took', async () => {
            const original = await record({ txIds: [ORIGINAL] })
            minedAs(HASH)

            await missOnNode()
            expect(await statusOf(original)).toBe('submitted')
            await reconcile()

            expect(await statusOf(original)).toBe('replaced')
        })
    })

    describe('finality depth', () => {
        const DEPTH = 12
        const ORIGINAL = `0x${'0a'.repeat(32)}` as Hex
        const REPLACEMENT = `0x${'0b'.repeat(32)}` as Hex
        const receiptAt = (
            blockNumber: number,
            status: '0x1' | '0x0' = '0x1',
        ) =>
            evmTransactionReceipt({
                transactionHash: HASH,
                blockNumber: `0x${blockNumber.toString(16)}`,
                status,
            })

        it('holds a mined row at confirming until its receipt is the recommended depth deep, then confirms it', async () => {
            const handler = vi.fn()
            settleHandlers.set('pipeline', handler)
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: DEPTH })

            await expect(reconcile()).resolves.toEqual({
                probed: 1,
                confirmed: 0,
                progressed: 1,
                failed: 0,
            })
            expect(await statuses()).toEqual(['confirming'])
            expect(handler).not.toHaveBeenCalled()

            node({ eth_getTransactionReceipt: receiptAt(1), head: DEPTH + 1 })

            await expect(reconcile()).resolves.toEqual({
                probed: 1,
                confirmed: 1,
                progressed: 0,
                failed: 0,
            })
            expect(await statuses()).toEqual(['confirmed'])
            expect(handler).toHaveBeenCalledExactlyOnceWith(
                [HASH],
                'mainnet',
                'confirmed',
            )
        })

        it('writes nothing on a pass that leaves a confirming row confirming', async () => {
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: 5 })
            await reconcile()

            await expect(reconcile()).resolves.toMatchObject({
                probed: 1,
                progressed: 0,
            })
            expect(await statuses()).toEqual(['confirming'])
        })

        it('holds a reverted row at confirming until the receipt is deep, then fails it', async () => {
            await record()
            node({
                eth_getTransactionReceipt: receiptAt(1, '0x0'),
                head: 5,
            })

            await reconcile()
            expect(await statuses()).toEqual(['confirming'])

            node({
                eth_getTransactionReceipt: receiptAt(1, '0x0'),
                head: DEPTH + 1,
            })
            await expect(reconcile()).resolves.toMatchObject({ failed: 1 })
            expect(await statuses()).toEqual(['failed'])
        })

        it('returns a confirming row to submitted when its receipt disappears, and counts depth from a new block when it returns', async () => {
            const handler = vi.fn()
            settleHandlers.set('pipeline', handler)
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: 5 })
            await reconcile()
            expect(await statuses()).toEqual(['confirming'])

            node({ eth_getTransactionByHash: HELD_BY_NODE, head: 6 })
            await expect(reconcile()).resolves.toEqual({
                probed: 1,
                confirmed: 0,
                progressed: 1,
                failed: 0,
            })
            expect(await statuses()).toEqual(['submitted'])
            expect(handler).not.toHaveBeenCalled()

            node({ eth_getTransactionReceipt: receiptAt(5), head: 16 })
            await reconcile()
            expect(await statuses()).toEqual(['confirming'])

            node({ eth_getTransactionReceipt: receiptAt(5), head: 17 })
            await reconcile()
            expect(await statuses()).toEqual(['confirmed'])
        })

        it('keeps a confirming row confirming when its receipt is missing but the node still serves it mined', async () => {
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: 5 })
            await reconcile()

            node({
                eth_getTransactionByHash: evmRpcTransaction({ hash: HASH }),
                head: 6,
            })

            await expect(reconcile()).resolves.toMatchObject({
                probed: 1,
                progressed: 0,
            })
            expect(await statuses()).toEqual(['confirming'])
        })

        it('counts a failed transaction read as a probe failure and leaves a confirming row as it is', async () => {
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: 5 })
            await reconcile()
            vi.spyOn(console, 'warn').mockImplementation(() => {})

            node({
                eth_getTransactionByHash: new EvmRpcErrorFixture(
                    -32603,
                    'internal error',
                ),
            })
            await reconcile()

            expect(await statuses()).toEqual(['confirming'])
            expect(failedProbeCounts()).toEqual([1])
        })

        it('holds a speed-up whose nonce was mined while its original is still confirming, and replaces it once the original is final', async () => {
            const original = await record({ txIds: [ORIGINAL] })
            vi.setSystemTime(Date.now() + 1_000)
            const speedUp = await record({
                txIds: [REPLACEMENT],
                replacesAttemptId: original,
            })
            const statusOf = async (id: string) =>
                (await db.select().from(SubmissionAttemptsSchema).all()).find(
                    row => row.id === id,
                )?.status
            const originalMined = (head: number) =>
                node({
                    latest: 1,
                    head,
                    eth_getTransactionReceipt: params =>
                        params[0] === ORIGINAL
                            ? evmTransactionReceipt({
                                  transactionHash: ORIGINAL,
                                  blockNumber: '0x1',
                              })
                            : null,
                })

            originalMined(5)
            await reconcile()

            expect(await statusOf(original)).toBe('confirming')
            expect(await statusOf(speedUp)).toBe('submitted')

            originalMined(DEPTH + 1)
            await reconcile()
            await reconcile()

            expect(await statusOf(original)).toBe('confirmed')
            expect(await statusOf(speedUp)).toBe('failed')
        })

        describe('a speed-up whose nonce was mined', () => {
            const recordPair = async () => {
                const original = await record({ txIds: [ORIGINAL] })
                vi.setSystemTime(Date.now() + 1_000)
                const speedUp = await record({
                    txIds: [REPLACEMENT],
                    replacesAttemptId: original,
                })
                return { original, speedUp }
            }
            const statusOf = async (id: string) =>
                (await db.select().from(SubmissionAttemptsSchema).all()).find(
                    row => row.id === id,
                )?.status
            const originalMined = (head: number) =>
                node({
                    latest: 1,
                    head,
                    eth_getTransactionReceipt: params =>
                        params[0] === ORIGINAL
                            ? evmTransactionReceipt({
                                  transactionHash: ORIGINAL,
                                  blockNumber: '0x1',
                              })
                            : null,
                })

            it('stays submitted in the pass where its original first reaches confirming, whatever order the two rows are written in', async () => {
                const { original, speedUp } = await recordPair()
                originalMined(5)

                await reconcile()

                expect(await statusOf(original)).toBe('confirming')
                expect(await statusOf(speedUp)).toBe('submitted')
            })

            it('stays submitted while its confirming original has no receipt for a pass but the node still serves it mined', async () => {
                const { original, speedUp } = await recordPair()
                originalMined(5)
                await reconcile()
                expect(await statusOf(original)).toBe('confirming')

                node({
                    latest: 1,
                    head: 6,
                    eth_getTransactionByHash: params =>
                        params[0] === ORIGINAL
                            ? evmRpcTransaction({ hash: ORIGINAL })
                            : null,
                })
                await reconcile()

                expect(await statusOf(original)).toBe('confirming')
                expect(await statusOf(speedUp)).toBe('submitted')
            })

            it('stays submitted when the original has a shallow receipt but its head read fails, so it never reached confirming', async () => {
                const { original, speedUp } = await recordPair()
                vi.spyOn(console, 'warn').mockImplementation(() => {})
                node({
                    latest: 1,
                    eth_blockNumber: new EvmRpcErrorFixture(
                        -32603,
                        'internal error',
                    ),
                    eth_getTransactionReceipt: params =>
                        params[0] === ORIGINAL
                            ? evmTransactionReceipt({
                                  transactionHash: ORIGINAL,
                                  blockNumber: '0x1',
                              })
                            : null,
                })

                await reconcile()

                expect(await statusOf(original)).toBe('submitted')
                expect(await statusOf(speedUp)).toBe('submitted')
            })
        })

        it('fails a reorged-out row the node dropped, and frees its nonce for the next send', async () => {
            await record()
            node({ eth_getTransactionReceipt: receiptAt(1), head: 5 })
            await reconcile()
            node({ head: 6 })
            await reconcile()
            expect(await statuses()).toEqual(['submitted'])
            const client = getClient(SCOPE)
            const sender = SENDER as `0x${string}`
            expect(
                await allocateEthereumNonce({
                    client,
                    scope: SCOPE,
                    sender,
                    db,
                }),
            ).toBe(1)

            pastGraceWindow()
            await missOnNode()
            await expect(reconcile()).resolves.toMatchObject({ failed: 1 })

            expect(await statuses()).toEqual(['failed'])
            expect(
                await allocateEthereumNonce({
                    client,
                    scope: SCOPE,
                    sender,
                    db,
                }),
            ).toBe(0)
        })

        it('settles on the first receipt where the chain is final at once', async () => {
            const avalanche = evmChainOf('avalanche')
            const scope: ChainScope = {
                chainId: 'avalanche',
                networkId: 'mainnet',
            }
            await record({ scope })
            const blockNumberCalls = vi.fn()
            node({
                eth_getTransactionReceipt: receiptAt(1),
                eth_blockNumber: () => {
                    blockNumberCalls()
                    return '0x1'
                },
            })

            await expect(reconcile(db, avalanche)).resolves.toMatchObject({
                confirmed: 1,
                progressed: 0,
            })
            expect(await statuses()).toEqual(['confirmed'])
            expect(blockNumberCalls).not.toHaveBeenCalled()
        })

        it('reads the head once per pass for rows in one scope', async () => {
            await record()
            await record({ txIds: [`0x${'cd'.repeat(32)}`], nonce: 1 })
            const blockNumberCalls = vi.fn()
            node({
                eth_getTransactionReceipt: params =>
                    evmTransactionReceipt({
                        transactionHash: params[0] as Hex,
                        blockNumber: '0x1',
                    }),
                eth_blockNumber: () => {
                    blockNumberCalls()
                    return '0x5'
                },
            })

            await reconcile()

            expect(blockNumberCalls).toHaveBeenCalledTimes(1)
            expect(await statuses()).toEqual(['confirming', 'confirming'])
        })

        it('leaves the row unchanged and counts a failure when the head cannot be read', async () => {
            await record()
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            node({
                eth_getTransactionReceipt: receiptAt(1),
                eth_blockNumber: new EvmRpcErrorFixture(
                    -32603,
                    'internal error',
                ),
            })

            await expect(reconcile()).resolves.toMatchObject({
                progressed: 0,
                confirmed: 0,
            })
            expect(await statuses()).toEqual(['submitted'])
            expect(failedProbeCounts()).toEqual([1])
        })
    })

    describe('a probe that keeps failing', () => {
        const N = PROBE_FAILURE_ESCALATION_STREAK
        const reporter = vi.fn()
        const internalError = () =>
            node({
                eth_getTransactionReceipt: new EvmRpcErrorFixture(
                    -32603,
                    'internal error',
                ),
            })
        const errorReports = () =>
            reporter.mock.calls
                .map(
                    call =>
                        call[0] as { severity: string; groupingKey?: string },
                )
                .filter(report => report.severity === 'error')
        // A full backoff apart, so every pass probes the row.
        const passes = async (count: number, ledgerDb = db) => {
            for (let pass = 0; pass < count; pass++) {
                vi.setSystemTime(Date.now() + PROBE_BACKOFF_MAX_MS)
                await reconcile(ledgerDb)
            }
        }

        beforeEach(() => {
            reporter.mockClear()
            logger.setErrorReporter(reporter)
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            vi.spyOn(console, 'error').mockImplementation(() => {})
        })

        afterEach(() => {
            logger.setErrorReporter(undefined)
            vi.restoreAllMocks()
        })

        it('reports once, at error severity, on the Nth consecutive failure', async () => {
            await record()
            internalError()

            await passes(N - 1)
            expect(errorReports()).toEqual([])

            await passes(1)
            expect(errorReports()).toHaveLength(1)
            // An unclassified node failure declares no code, so its own
            // site's stack does the grouping.
            expect(errorReports()[0]?.groupingKey).toBeUndefined()

            await passes(1)
            expect(errorReports()).toHaveLength(1)
        })

        it('escalates on the failure whose wait first reaches PROBE_BACKOFF_MAX_MS', async () => {
            await record()
            internalError()
            const backoffs = () =>
                [...probeFailures.values()].map(({ intervalMs }) => intervalMs)

            await passes(N - 1)
            expect(backoffs()[0]).toBeLessThan(PROBE_BACKOFF_MAX_MS)

            await passes(1)
            expect(backoffs()).toEqual([PROBE_BACKOFF_MAX_MS])
            expect(errorReports()).toHaveLength(1)
        })

        it('escalates a non-viem failure under the escalation site, not evm.unknown', async () => {
            await record()
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                }),
            })

            // The ledger write is the reachable non-viem failure: a closed or
            // corrupted DB throws a plain Error into this catch, where
            // toEvmError would have mislabeled it `evm.unknown`.
            const failingLedger = new Proxy(db, {
                get(target, prop, receiver) {
                    if (prop === 'update') {
                        throw new Error('ledger write failed')
                    }
                    return Reflect.get(target, prop, receiver)
                },
            })

            await passes(N, failingLedger)

            expect(errorReports()).toEqual([
                expect.objectContaining({
                    severity: 'error',
                    groupingKey: 'ethereum reconcile: probe kept failing',
                }),
            ])
        })

        it('starts the streak over after a clean pass', async () => {
            await record()
            internalError()
            await passes(N - 1)
            node({ eth_getTransactionByHash: HELD_BY_NODE })
            await passes(1)
            internalError()

            await passes(N - 1)

            expect(errorReports()).toEqual([])
        })

        it('drops the streak of a row that settles', async () => {
            await record()
            internalError()
            await passes(2)
            expect(probeFailures.size).toBe(1)
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                }),
            })

            await passes(1)

            expect(probeFailures.size).toBe(0)
        })

        it('drops the streak of a row that left the open set', async () => {
            await record()
            internalError()
            await passes(2)
            const [id] = [...probeFailures.keys()]
            await resolveSubmissionAttempt({
                db,
                id: id as string,
                status: 'failed',
            })

            await reconcile()

            expect(probeFailures.size).toBe(0)
        })

        it.each([429, 500])(
            'does not report an RPC %i however long it lasts',
            async status => {
                await record()
                server.use(
                    http.post(
                        TEST_RPC_URL,
                        () => new HttpResponse(null, { status }),
                    ),
                )

                await passes(N)

                expect(probeFailures.size).toBe(1)
                expect(failedProbeCounts()).toEqual([N])
                expect(errorReports()).toEqual([])
            },
        )
    })

    describe('a refusal the node gives on every retry', () => {
        // A public node refuses a receipt from past its history window, and
        // answers the same on every retry.
        const ARCHIVE_REFUSAL = new EvmRpcErrorFixture(
            -32602,
            'Archive requests require a personal token',
        )
        const TICK_MS = 3_000
        const OTHER = `0x${'0c'.repeat(32)}` as Hex
        let receiptReads: number
        const refuseReceipts = () =>
            node({
                eth_getTransactionReceipt: () => {
                    receiptReads++
                    return ARCHIVE_REFUSAL
                },
            })
        const statusOf = async (id: string) =>
            (await db.select().from(SubmissionAttemptsSchema).all()).find(
                row => row.id === id,
            )?.status
        const reconcileOneRow = () =>
            reconcileEthereumSubmissions({
                chain: ETHEREUM,
                settleHandlers,
                probeFailures,
                probeRotation,
                absences,
                getClient,
                getNodeClients,
                db,
                limit: 1,
            })

        beforeEach(() => {
            receiptReads = 0
            vi.spyOn(console, 'warn').mockImplementation(() => {})
        })

        afterEach(() => vi.restoreAllMocks())

        it('probes the row on the next tick after one failure, then waits twice as long after each further one', async () => {
            await record()
            refuseReceipts()
            const probedOnTicks: number[] = []

            for (let tick = 0; tick < 16; tick++) {
                const before = receiptReads
                await reconcile()
                if (receiptReads > before) probedOnTicks.push(tick)
                vi.setSystemTime(Date.now() + TICK_MS)
            }

            expect(probedOnTicks).toEqual([0, 1, 3, 7, 15])
            expect(await statuses()).toEqual(['submitted'])
        })

        it('waits at most PROBE_BACKOFF_MAX_MS, then settles the row once the node answers', async () => {
            await record()
            refuseReceipts()
            for (let failure = 0; failure < 12; failure++) {
                vi.setSystemTime(Date.now() + PROBE_BACKOFF_MAX_MS)
                await reconcile()
            }
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                }),
            })

            vi.setSystemTime(Date.now() + PROBE_BACKOFF_MAX_MS - 1)
            await expect(reconcile()).resolves.toMatchObject({ probed: 0 })
            expect(await statuses()).toEqual(['submitted'])

            vi.setSystemTime(Date.now() + 1)
            await expect(reconcile()).resolves.toMatchObject({ confirmed: 1 })
            expect(await statuses()).toEqual(['confirmed'])
        })

        it('probes a newer row in the place of one waiting out its backoff', async () => {
            const refused = await record()
            vi.setSystemTime(Date.now() + 1_000)
            const answered = await record({ txIds: [OTHER], nonce: 1 })
            node({
                eth_getTransactionReceipt: params =>
                    params[0] === HASH
                        ? ARCHIVE_REFUSAL
                        : evmTransactionReceipt({ transactionHash: OTHER }),
            })

            await reconcileOneRow()
            await reconcileOneRow()

            expect(await statusOf(refused)).toBe('submitted')
            expect(await statusOf(answered)).toBe('confirmed')
        })

        it('keeps the streak of a due row that a full pass left out', async () => {
            refuseReceipts()
            await record()
            vi.setSystemTime(Date.now() + 1_000)
            const leftOut = await record({ txIds: [OTHER], nonce: 1 })
            await reconcileOneRow()
            vi.setSystemTime(Date.now() + 1_000)
            // The older row is waiting, so this pass probes the newer one.
            await reconcileOneRow()
            expect(probeFailures.get(leftOut)?.failedProbes).toBe(1)

            // Both are due, and only the older one fits the pass.
            vi.setSystemTime(Date.now() + PROBE_BACKOFF_BASE_MS)
            await reconcileOneRow()

            expect(probeFailures.get(leftOut)?.failedProbes).toBe(1)
        })

        it('probes a waiting row at once when the device clock moved back', async () => {
            await record()
            refuseReceipts()
            await reconcile()
            const before = receiptReads

            vi.setSystemTime(Date.now() - 10 * 60_000)
            await reconcile()

            expect(receiptReads).toBeGreaterThan(before)
        })

        it('probes a waiting row at once after a reset, and keeps counting its failures', async () => {
            await record()
            refuseReceipts()
            await reconcile()
            await reconcile()
            const before = receiptReads

            await reconcile()
            expect(receiptReads).toBe(before)

            makeProbeFailuresDue(probeFailures)
            await reconcile()

            expect(receiptReads).toBeGreaterThan(before)
            expect(failedProbeCounts()).toEqual([2])
        })
    })

    describe('a backlog of open rows', () => {
        const OTHER_SENDER = '0x00000000000000000000000000000000000000bb'
        const hashOf = (index: number) =>
            `0x${index.toString(16).padStart(64, '0')}` as Hex
        const LATER = `0x${'0b'.repeat(32)}` as Hex
        const REFUSING = new Set([hashOf(0), hashOf(1), hashOf(2)])

        it('probes a later send from another sender behind a full pass of pending and failing rows, and every row in turn', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {})
            // Three failing rows, then twenty pending ones, all older than the later send.
            for (let index = 0; index < 23; index++) {
                await record({ txIds: [hashOf(index)], nonce: index })
                vi.setSystemTime(Date.now() + 1)
            }
            const later = await record({
                txIds: [LATER],
                sender: OTHER_SENDER,
                nonce: 0,
            })
            const receiptReads = new Map<string, number>()
            node({
                eth_getTransactionByHash: HELD_BY_NODE,
                eth_getTransactionReceipt: params => {
                    const hash = params[0] as Hex
                    receiptReads.set(hash, (receiptReads.get(hash) ?? 0) + 1)
                    if (REFUSING.has(hash)) {
                        return new EvmRpcErrorFixture(-32602, 'refused')
                    }
                    return hash === LATER
                        ? evmTransactionReceipt({ transactionHash: LATER })
                        : null
                },
            })

            await expect(reconcile()).resolves.toMatchObject({ probed: 20 })
            await expect(reconcile()).resolves.toMatchObject({
                probed: 20,
                confirmed: 1,
            })

            const rows = await db.select().from(SubmissionAttemptsSchema).all()
            expect(rows.find(row => row.id === later)?.status).toBe('confirmed')
            expect(receiptReads.get(LATER)).toBe(1)
            for (let index = 3; index < 23; index++) {
                expect(receiptReads.get(hashOf(index))).toBeGreaterThan(0)
            }

            // Past their backoff, the failing rows are the least recently probed.
            vi.setSystemTime(Date.now() + PROBE_BACKOFF_BASE_MS)
            await reconcile()

            for (const hash of REFUSING) {
                expect(receiptReads.get(hash)).toBe(2)
            }
            vi.restoreAllMocks()
        })
    })

    describe('tokens a mined send delivered', () => {
        const TSLAX = '0x8aD3c73F833d3F9A523aB01476625F269aEb7Cf0'
        const deliveryLog = {
            address: TSLAX.toLowerCase(),
            topics: encodeEventTopics({
                abi: erc20Abi,
                eventName: 'Transfer',
                args: {
                    from: '0x00000000000000000000000000000000000000bb',
                    to: SENDER,
                },
            }),
            data: encodeAbiParameters([{ type: 'uint256' }], [5n]),
            blockHash: `0x${'11'.repeat(32)}`,
            blockNumber: '0x1',
            logIndex: '0x0',
            transactionHash: HASH,
            transactionIndex: '0x0',
            removed: false,
        } as const

        const nftSendLog = {
            ...deliveryLog,
            topics: encodeEventTopics({
                abi: erc721Abi,
                eventName: 'Transfer',
                args: {
                    from: SENDER,
                    to: '0x00000000000000000000000000000000000000bb',
                    tokenId: 7n,
                },
            }),
            data: '0x',
        } as const
        const tokenSendLog = {
            ...deliveryLog,
            topics: encodeEventTopics({
                abi: erc20Abi,
                eventName: 'Transfer',
                args: {
                    from: SENDER,
                    to: '0x00000000000000000000000000000000000000bb',
                },
            }),
        } as const

        const reconcileWithSightings = (tokenSightings: TokenSightings) =>
            reconcileEthereumSubmissions({
                chain: ETHEREUM,
                settleHandlers,
                probeFailures,
                probeRotation,
                absences,
                getClient,
                getNodeClients,
                tokenSightings,
                db,
            })

        it('records them against the sender once the receipt is final', async () => {
            await record()
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [deliveryLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)

            expect(tokenSightings.of(SCOPE, SENDER)).toEqual([
                getAddress(TSLAX),
            ])
        })

        it('records them while the receipt is still short of depth', async () => {
            await record()
            node({
                head: 5,
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [deliveryLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)

            expect(await statuses()).toEqual(['confirming'])
            expect(tokenSightings.of(SCOPE, SENDER)).toEqual([
                getAddress(TSLAX),
            ])
        })

        it("marks the sender's NFT list stale once when an NFT send is mined and once when final", async () => {
            await record()
            node({
                head: 5,
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [nftSendLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)
            expect(tokenSightings.takeSend(SCOPE, SENDER)).toBe(true)

            await reconcileWithSightings(tokenSightings)
            expect(tokenSightings.takeSend(SCOPE, SENDER)).toBe(false)

            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [nftSendLog],
                }),
            })
            await reconcileWithSightings(tokenSightings)
            expect(await statuses()).toEqual(['confirmed'])
            expect(tokenSightings.takeSend(SCOPE, SENDER)).toBe(true)
        })

        it("leaves the sender's NFT list alone for a send that moves no NFT", async () => {
            await record()
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [tokenSendLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)

            expect(await statuses()).toEqual(['confirmed'])
            expect(tokenSightings.hasSend(SCOPE, SENDER)).toBe(false)
        })

        it('records nothing for a reverted transaction', async () => {
            await record()
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    status: '0x0',
                    logs: [deliveryLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)

            expect(tokenSightings.of(SCOPE, SENDER)).toEqual([])
        })

        it('records nothing for a row with no sender', async () => {
            await record({ sender: null, nonce: null })
            node({
                eth_getTransactionReceipt: evmTransactionReceipt({
                    transactionHash: HASH,
                    logs: [deliveryLog],
                }),
            })
            const tokenSightings = createTokenSightings()

            await reconcileWithSightings(tokenSightings)

            expect(tokenSightings.of(SCOPE, SENDER)).toEqual([])
        })
    })
})
