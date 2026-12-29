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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import {
    toScopeKey,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    reconcileOpenSubmissions,
    probeSubmissionAttempt,
    setSubmissionSettledHandler,
} from '..'
import {
    getOpenSubmissionAttempts,
    recordSubmissionAttempt,
    resolveSubmissionAttempt,
    markSubmissionUnknown,
    SubmissionAttemptsSchema,
    type SubmissionAttempt,
} from '@perawallet/wallet-core-signing'
import { ALGORAND_CHAIN_ID } from '../../../chain-id'
import type { SubmissionProbeClient } from '../reconcile'

type PendingResponse = Record<string, unknown>

const makeClient = ({
    pending,
    pendingError,
    indexer,
    indexerError,
    indexerRound = 10,
    isMigrating = false,
    healthError,
}: {
    pending?: PendingResponse
    pendingError?: Error
    indexer?: unknown
    indexerError?: Error
    indexerRound?: number
    isMigrating?: boolean
    healthError?: Error
} = {}): SubmissionProbeClient => ({
    client: {
        algod: {
            pendingTransactionInformation: () => ({
                do: () =>
                    pendingError
                        ? Promise.reject(pendingError)
                        : Promise.resolve(pending ?? {}),
            }),
        },
        indexer: {
            lookupTransactionByID: () => ({
                do: () =>
                    indexerError
                        ? Promise.reject(indexerError)
                        : Promise.resolve(indexer ?? {}),
            }),
            makeHealthCheck: () => ({
                do: () =>
                    healthError
                        ? Promise.reject(healthError)
                        : Promise.resolve({
                              round: indexerRound,
                              'is-migrating': isMigrating,
                          }),
            }),
        },
    },
})

/** algosdk's BaseHTTPClientError shape: a non-2xx carries `.response.status`. */
const httpError = (status: number): Error =>
    Object.assign(new Error(`HTTP ${status}`), { response: { status } })

// algod's duplicate message is only recognised with a full-length id.
const OWN_TX_ID = 'A'.repeat(52)
const SECOND_TX_ID = 'B'.repeat(52)
const OTHER_TX_ID = 'C'.repeat(52)
const IN_LEDGER = 'transaction already in ledger'

describe('submission reconciler', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
        setSubmissionSettledHandler('cosign', null)
    })

    const record = async (
        overrides: Partial<Parameters<typeof recordSubmissionAttempt>[0]> = {},
    ) =>
        recordSubmissionAttempt({
            db,
            scope: {
                chainId: ALGORAND_CHAIN_ID,
                networkId: 'mainnet',
            } as const,
            txIds: ['TXID-1'],
            flow: 'cosign',
            chainData: { family: 'algorand', lastValid: 100 },
            ...overrides,
        })

    const attemptFrom = (id: string): SubmissionAttempt => ({
        id,
        network: 'mainnet',
        txIds: ['TXID-1'],
        intentKey: null,
        flow: 'cosign',
        sender: null,
        status: 'submitted',
        chainData: { family: 'algorand', lastValid: 100 },
        nonce: null,
        createdAt: 0,
        resolvedAt: null,
    })

    it('confirms a row whose transaction is committed on algod', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({ pending: { 'confirmed-round': 42 } }),
        )
        expect(outcome).toBe('confirmed')
    })

    it('reads the real algosdk camelCase shape (schema-decoded response)', async () => {
        const id = await record()
        // algosdk decodes the wire msgpack into camelCase fields.
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pending: { confirmedRound: 42n, poolError: '' },
            }),
        )
        expect(outcome).toBe('confirmed')
    })

    it('leaves a row open while the transaction is in the pool', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({ pending: { 'in-pool': true } }),
        )
        expect(outcome).toBeNull()
    })

    describe('a pool error', () => {
        const probe = async (
            chain: Parameters<typeof makeClient>[0],
            txIds: string[] = [OWN_TX_ID],
        ) =>
            probeSubmissionAttempt(
                { ...attemptFrom(await record({ txIds })), txIds },
                makeClient(chain),
            )

        // The decoded response carries `txn` too, which alone reads as still pooled.
        describe.each([
            ['wire', (message: string) => ({ 'pool-error': message })],
            [
                'algosdk decoded',
                (message: string) => ({ poolError: message, txn: {} }),
            ],
        ])('in the %s shape', (_shape, dropped) => {
            it('keeps the row open up to lastValid', async () => {
                expect(
                    await probe({
                        pending: dropped('overspend'),
                        indexerError: httpError(404),
                        indexerRound: 100,
                    }),
                ).toBeNull()
            })

            it('fails the row once the indexer is past lastValid without it', async () => {
                expect(
                    await probe({
                        pending: dropped('overspend'),
                        indexerError: httpError(404),
                        indexerRound: 101,
                    }),
                ).toBe('failed')
            })

            it.each([
                ['does not have it', 404],
                ['cannot be asked', 503],
            ])(
                'confirms an id the node reports in its ledger when the indexer %s',
                async (_case, status) => {
                    expect(
                        await probe({
                            pending: dropped(`${IN_LEDGER}: ${OWN_TX_ID}`),
                            indexerError: httpError(status),
                            indexerRound: 101,
                        }),
                    ).toBe('confirmed')
                },
            )
        })

        it.each([
            ['cannot be asked', { indexerError: httpError(503) }],
            [
                'is migrating',
                { indexerError: httpError(404), isMigrating: true },
            ],
        ])(
            'keeps the row open past lastValid while the indexer %s',
            async (_case, indexer) => {
                expect(
                    await probe({
                        pending: { 'pool-error': 'overspend' },
                        indexerRound: 101,
                        ...indexer,
                    }),
                ).toBeNull()
            },
        )

        it('confirms a transaction the indexer has, whatever the node says', async () => {
            expect(
                await probe({
                    pending: { 'pool-error': 'overspend' },
                    indexer: { 'confirmed-round': 42 },
                }),
            ).toBe('confirmed')
        })

        it('confirms a group when the node reports another of its ids', async () => {
            expect(
                await probe(
                    {
                        pending: {
                            'pool-error': `${IN_LEDGER}: ${SECOND_TX_ID}`,
                        },
                        indexerError: httpError(404),
                        indexerRound: 100,
                    },
                    [OWN_TX_ID, SECOND_TX_ID],
                ),
            ).toBe('confirmed')
        })

        it.each([
            ['names another transaction', `${IN_LEDGER}: ${OTHER_TX_ID}`],
            ['names no transaction', IN_LEDGER],
            ['is worded differently', `txn ${OWN_TX_ID} is already committed`],
        ])(
            'leaves a duplicate report that %s to the indexer',
            async (_case, poolError) => {
                const pending = { 'pool-error': poolError }

                expect(
                    await probe({
                        pending,
                        indexerError: httpError(404),
                        indexerRound: 100,
                    }),
                ).toBeNull()
                expect(await probe({ pending })).toBe('confirmed')
            },
        )

        it('holds the cosign settle until the chain proves the outcome', async () => {
            await record()
            const settled: string[] = []
            setSubmissionSettledHandler(
                'cosign',
                (_txIds, _network, status) => {
                    settled.push(status)
                },
            )
            const passAt = (indexerRound: number) =>
                reconcileOpenSubmissions({
                    db,
                    getClient: () =>
                        makeClient({
                            pending: { 'pool-error': 'overspend' },
                            indexerError: httpError(404),
                            indexerRound,
                        }),
                })
            const statuses = async () =>
                (await db.select().from(SubmissionAttemptsSchema).all()).map(
                    row => row.status,
                )

            expect(await passAt(100)).toMatchObject({ probed: 1, failed: 0 })
            expect(settled).toEqual([])
            expect(await statuses()).toEqual(['submitted'])

            expect(await passAt(101)).toMatchObject({ probed: 1, failed: 1 })
            expect(settled).toEqual(['failed'])
            expect(await statuses()).toEqual(['failed'])
        })
    })

    it('confirms via the indexer when algod no longer tracks the tx', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pendingError: httpError(404),
                indexer: { 'confirmed-round': 42 },
            }),
        )
        expect(outcome).toBe('confirmed')
    })

    it('resolves failed once lastValid has passed with nothing landed', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pendingError: httpError(404),
                indexerError: httpError(404),
                indexerRound: 101,
            }),
        )
        expect(outcome).toBe('failed')
    })

    it('expires an attempt recorded before its validity window moved to chain data at its original round', async () => {
        const legacy = createTestDatabase()
        try {
            await runMigrations(
                legacy.db,
                Object.fromEntries(
                    Object.entries(migrations).filter(
                        ([tag]) => tag < '0019_chain_data_scope_columns',
                    ),
                ),
            )
            await legacy.db.run(sql`
                INSERT INTO submission_attempts (id, network, tx_ids_json, flow, status, last_valid, created_at)
                VALUES ('LEGACY', 'algorand/mainnet', '["TXID-1"]', 'cosign', 'submitted', 100, 1)
            `)
            await runMigrations(legacy.db, migrations)
            const [attempt] = await getOpenSubmissionAttempts({ db: legacy.db })
            const absent = {
                pendingError: httpError(404),
                indexerError: httpError(404),
            }

            expect(
                await probeSubmissionAttempt(
                    attempt!,
                    makeClient({ ...absent, indexerRound: 100 }),
                ),
            ).toBeNull()
            expect(
                await probeSubmissionAttempt(
                    attempt!,
                    makeClient({ ...absent, indexerRound: 101 }),
                ),
            ).toBe('failed')
        } finally {
            legacy.teardown()
        }
    })

    it('leaves a row open when algod is unreachable, past lastValid or not', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                // A 503 from algod is not a "never saw it" — concluding
                // absence from it would skip the only authoritative probe.
                pendingError: httpError(503),
                indexerError: httpError(404),
                indexerRound: 101,
            }),
        )
        expect(outcome).toBeNull()
    })

    it('does not fail a row on a 404 the indexer has not caught up to', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pendingError: httpError(404),
                indexerError: httpError(404),
                // Lags behind lastValid: the 404 proves nothing about rounds
                // this indexer has yet to process.
                indexerRound: 60,
            }),
        )
        expect(outcome).toBeNull()
    })

    it('does not fail a row while the indexer is migrating', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pendingError: httpError(404),
                indexerError: httpError(404),
                indexerRound: 101,
                isMigrating: true,
            }),
        )
        expect(outcome).toBeNull()
    })

    it('leaves a row open when the indexer probe fails transiently', async () => {
        const id = await record()
        const outcome = await probeSubmissionAttempt(
            attemptFrom(id),
            makeClient({
                pendingError: httpError(404),
                // A 503 is not evidence of absence — treating it as one would
                // fail a group that may well be on chain.
                indexerError: httpError(503),
                indexerRound: 101,
            }),
        )
        expect(outcome).toBeNull()
    })

    it('leaves a row without a txid open (nothing to probe)', async () => {
        const id = await record({ txIds: [] })
        const outcome = await probeSubmissionAttempt(
            { ...attemptFrom(id), txIds: [] },
            makeClient(),
        )
        expect(outcome).toBeNull()
    })

    it('resolves settled rows in the database and invokes the flow handler', async () => {
        const id = await record()
        const settled: Array<{ txIds: string[]; status: string }> = []
        setSubmissionSettledHandler('cosign', (txIds, _network, status) => {
            settled.push({ txIds, status })
        })

        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () => makeClient({ pending: { 'confirmed-round': 42 } }),
        })

        expect(summary).toEqual({
            probed: 1,
            confirmed: 1,
            progressed: 0,
            failed: 0,
        })
        expect(settled).toEqual([{ txIds: ['TXID-1'], status: 'confirmed' }])

        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ status: 'confirmed' })
    })

    it('settles an attempt stored under a scope key', async () => {
        await record({ txIds: ['TXID-LEGACY'] })
        const keyedId = await record({ txIds: ['TXID-KEYED'] })
        await db
            .update(SubmissionAttemptsSchema)
            .set({
                scope: toScopeKey({
                    chainId: ALGORAND_CHAIN_ID,
                    networkId: 'mainnet',
                } as const),
            })
            .where(eq(SubmissionAttemptsSchema.id, keyedId))
            .run()
        const handled: string[] = []
        setSubmissionSettledHandler('cosign', (_txIds, network) => {
            handled.push(network)
        })
        const getClient = vi.fn(() =>
            makeClient({ pending: { 'confirmed-round': 42 } }),
        )

        const summary = await reconcileOpenSubmissions({ db, getClient })

        expect(getClient).toHaveBeenCalledTimes(1)
        expect(getClient).toHaveBeenCalledWith({
            chainId: 'algorand',
            networkId: 'mainnet',
        })
        expect(summary).toEqual({
            probed: 2,
            confirmed: 2,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows.map(row => row.status)).toEqual(['confirmed', 'confirmed'])
        expect(handled).toEqual(['mainnet', 'mainnet'])
    })

    it('leaves an attempt whose stored network cannot be decoded open', async () => {
        const id = await record()
        await db
            .update(SubmissionAttemptsSchema)
            .set({ scope: 'not-a-network' as ChainScopeKey })
            .where(eq(SubmissionAttemptsSchema.id, id))
            .run()
        const getClient = vi.fn(() => makeClient())

        const summary = await reconcileOpenSubmissions({ db, getClient })

        expect(getClient).not.toHaveBeenCalled()
        expect(summary).toEqual({
            probed: 0,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ status: 'submitted' })
    })

    it('resolves unknown-status rows too (left open by a lost-ack submit)', async () => {
        // Not the default cosign flow: this asserts unknown-status handling,
        // not the settle-handler gate.
        const id = await record({ flow: 'rekey' })
        await markSubmissionUnknown({ db, id })

        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () =>
                makeClient({
                    pendingError: httpError(404),
                    indexerError: httpError(404),
                    indexerRound: 101,
                }),
        })

        expect(summary).toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 1,
        })
    })

    it('prunes stale resolved rows on each pass, even with nothing open', async () => {
        const id = await record()
        await resolveSubmissionAttempt({ db, id, status: 'confirmed' })
        await db
            .update(SubmissionAttemptsSchema)
            .set({ createdAt: 0, resolvedAt: 0 })
            .where(eq(SubmissionAttemptsSchema.id, id))
            .run()

        await reconcileOpenSubmissions({ db, retentionMs: 1 })

        // The table grows with every submission; without a sweep it grows
        // for the life of the install.
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows).toHaveLength(0)
    })

    it("neither probes nor counts another chain's open rows", async () => {
        const ethereumId = await record({
            scope: { chainId: 'ethereum', networkId: 'mainnet' },
            txIds: ['0xabc'],
            flow: 'pipeline',
        })
        const algorandId = await record({ flow: 'rekey' })
        const getClient = vi.fn(() =>
            makeClient({ pending: { 'confirmed-round': 42 } }),
        )

        const summary = await reconcileOpenSubmissions({
            db,
            limit: 1,
            getClient,
        })

        // limit 1 with the Ethereum row recorded first: it would have taken the slot.
        expect(summary).toEqual({
            probed: 1,
            confirmed: 1,
            progressed: 0,
            failed: 0,
        })
        expect(getClient).toHaveBeenCalledTimes(1)
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows.find(row => row.id === ethereumId)?.status).toBe(
            'submitted',
        )
        expect(rows.find(row => row.id === algorandId)?.status).toBe(
            'confirmed',
        )
    })

    it('is a no-op when no open rows exist', async () => {
        const summary = await reconcileOpenSubmissions({ db })
        expect(summary).toEqual({
            probed: 0,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
    })

    it('leaves rows open when the chain is unreachable', async () => {
        const id = await record()
        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () =>
                makeClient({
                    pendingError: new Error('network down'),
                    indexerError: new Error('network down'),
                    healthError: new Error('network down'),
                }),
        })

        // Examined, but nothing settled: an unreachable node is not evidence
        // that the group failed.
        expect(summary).toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })

        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ status: 'submitted' })
    })
    it('leaves a cosign row open when no settle handler is registered', async () => {
        const id = await record({ flow: 'cosign' })
        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () => makeClient({ pending: { 'confirmed-round': 42 } }),
        })

        // Resolving here would make the row terminal with nobody having
        // replayed the handoff — the settle event would be lost for good.
        expect(summary).toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ id, status: 'submitted' })
    })

    it('leaves a cosign row open when its settle handler throws', async () => {
        const id = await record({ flow: 'cosign' })
        setSubmissionSettledHandler('cosign', () => {
            throw new Error('handoff replay failed')
        })

        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () => makeClient({ pending: { 'confirmed-round': 42 } }),
        })

        expect(summary).toEqual({
            probed: 1,
            confirmed: 0,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ id, status: 'submitted' })
    })

    it('resolves a stale cosign row whose handler never registered', async () => {
        const id = await record({ flow: 'cosign' })
        // Older than STALE_OPEN_ATTEMPT_MS: the handoff is unrecoverable, and
        // holding the row open would re-probe it every tick forever.
        await db
            .update(SubmissionAttemptsSchema)
            .set({ createdAt: Date.now() - 2 * 60 * 60 * 1000 })
            .where(eq(SubmissionAttemptsSchema.id, id))
            .run()

        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () => makeClient({ pending: { 'confirmed-round': 42 } }),
        })

        expect(summary).toEqual({
            probed: 1,
            confirmed: 1,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ id, status: 'confirmed' })
    })

    it('resolves a handler-less flow that owns no external state', async () => {
        const id = await record({ flow: 'rekey' })
        const summary = await reconcileOpenSubmissions({
            db,
            getClient: () => makeClient({ pending: { 'confirmed-round': 42 } }),
        })

        expect(summary).toEqual({
            probed: 1,
            confirmed: 1,
            progressed: 0,
            failed: 0,
        })
        const rows = await db.select().from(SubmissionAttemptsSchema).all()
        expect(rows[0]).toMatchObject({ id, status: 'confirmed' })
    })
})
