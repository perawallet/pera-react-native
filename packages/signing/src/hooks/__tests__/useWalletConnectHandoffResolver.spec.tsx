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

// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, act, waitFor } from '@testing-library/react'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const mocks = vi.hoisted(() => ({
    getSignRequestsWithSignatures: vi.fn(),
    classifyHandoffPoll: vi.fn(),
    resolveHandoffOutcome: vi.fn(),
    markConfirmed: vi.fn(),
    addSignature: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-multisig', () => ({
    addSignature: mocks.addSignature,
    getSignRequestsWithSignatures: mocks.getSignRequestsWithSignatures,
    getSignRequestsWithSignaturesQueryKey: (
        scope: ChainScope,
        signRequestId: string,
    ) => ['multisig', 'sign-request-with-signatures', { scope, signRequestId }],
    useMarkSignRequestsConfirmedMutation: () => ({
        markConfirmed: mocks.markConfirmed,
        isPending: false,
    }),
}))

import { useDeviceStore } from '@perawallet/wallet-core-device'
import { useWalletConnectHandoffResolver } from '../useWalletConnectHandoffResolver'
import { useWalletConnectHandoffsStore } from '../../store/walletConnectHandoffsStore'
import type { ResolverMessages } from '../../chain-adapter'
import { registerFakePlannerAdapter } from '../../__tests__/fakePlannerAdapter'
import type { PendingWalletConnectHandoff } from '../../pipeline/walletConnectHandoffs'

const messages: ResolverMessages = {
    declined: 'multisig.sync_sign.errors.declined',
    expired: 'multisig.sync_sign.errors.expired',
    failed: 'multisig.sync_sign.errors.failed',
    noTransactions: 'multisig.sync_sign.errors.no_transactions',
    deliveryFailed: 'multisig.sync_sign.errors.delivery_failed',
    assemblyFailed: (reason: string) =>
        `multisig.sync_sign.errors.assembly_failed:${reason}`,
}

// Injected peer delivery; this suite stubs `resolveHandoffOutcome`, so these
// are pass-through no-ops that only satisfy the hook's required arg.
const delivery = {
    deliverResult: vi.fn().mockResolvedValue(undefined),
    deliverSoftReject: vi.fn().mockResolvedValue(undefined),
    deliverError: vi.fn().mockResolvedValue(undefined),
}

const makeHandoff = (
    signRequestId: string,
    overrides: Partial<PendingWalletConnectHandoff> = {},
): PendingWalletConnectHandoff => ({
    signRequestId,
    multisigAddress: 'MSIG_ADDR',
    msigMetadata: { version: 1, threshold: 2, addresses: ['A', 'B', 'C'] },
    expectedRawTransactionsBase64: [btoa('raw-tx-1')],
    deviceId: 'device-1',
    scope: { chainId: 'algorand', networkId: 'testnet' },
    callbacks: {},
    sourceType: 'walletconnect',
    registeredAt: Date.now(),
    ...overrides,
})

const recovery = {
    clientId: 'wc-client-1',
    payloadId: 7,
    indicesToSign: [0],
    totalLength: 1,
}

let queryClient: QueryClient

const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children)

describe('useWalletConnectHandoffResolver', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useWalletConnectHandoffsStore.getState().resetState()
        useDeviceStore.getState().resetState()
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
        mocks.getSignRequestsWithSignatures.mockResolvedValue([{ id: 'sr-1' }])
        mocks.classifyHandoffPoll.mockReturnValue({ kind: 'keep-polling' })
        mocks.resolveHandoffOutcome.mockResolvedValue(undefined)
        // Stubs the planner's classifier and delivery so this suite verifies
        // only the poll -> classify -> resolve wiring.
        registerFakePlannerAdapter({
            classifyHandoffPoll: mocks.classifyHandoffPoll,
            resolveHandoffOutcome: mocks.resolveHandoffOutcome,
        })
    })

    afterEach(() => {
        queryClient.clear()
    })

    it('polls each registered handoff', async () => {
        mocks.getSignRequestsWithSignatures.mockImplementation(
            (
                _network: string,
                params: { proposed_sign_request_ids: string[] },
            ) => Promise.resolve([{ id: params.proposed_sign_request_ids[0] }]),
        )
        useWalletConnectHandoffsStore.getState().register(makeHandoff('sr-1'))
        useWalletConnectHandoffsStore.getState().register(makeHandoff('sr-2'))

        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: true,
                    messages,
                    delivery,
                }),
            { wrapper },
        )

        await waitFor(() => {
            const polledIds =
                mocks.getSignRequestsWithSignatures.mock.calls.map(
                    call => call[1].proposed_sign_request_ids[0],
                )
            expect(polledIds).toContain('sr-1')
            expect(polledIds).toContain('sr-2')
        })
    })

    it('delivers a terminal outcome to resolveHandoffOutcome', async () => {
        const outcome = { kind: 'soft-reject', reason: 'declined' }
        mocks.classifyHandoffPoll.mockReturnValue(outcome)
        const handoff = makeHandoff('sr-1')
        useWalletConnectHandoffsStore.getState().register(handoff)

        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: true,
                    messages,
                    delivery,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
        )
        expect(mocks.resolveHandoffOutcome).toHaveBeenCalledWith({
            outcome,
            handoff,
            messages,
            delivery,
            markConfirmed: expect.any(Function),
            cancelRequest: expect.any(Function),
        })
    })

    describe('device id', () => {
        const resolveArgs = () =>
            mocks.resolveHandoffOutcome.mock.calls[0][0] as {
                markConfirmed: (input: object) => Promise<void>
                cancelRequest: () => Promise<void>
            }

        const sentIds = async () => {
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'pending', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'no-transactions' },
            })
            const handoff = makeHandoff('sr-1')
            useWalletConnectHandoffsStore.getState().register(handoff)
            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )
            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )
            return async () => {
                await resolveArgs().markConfirmed({
                    scope: handoff.scope,
                    deviceId: handoff.deviceId,
                    signRequestIds: ['sr-1'],
                })
                await resolveArgs().cancelRequest()
                return {
                    poll: mocks.getSignRequestsWithSignatures.mock.calls[0][1]
                        .device_id,
                    confirm: mocks.markConfirmed.mock.lastCall?.[0],
                    cancel: mocks.addSignature.mock.lastCall?.[2][0].device_id,
                }
            }
        }

        it("asks with the deployment's current id, read at each request", async () => {
            useDeviceStore.getState().setDeviceID('live', 'device-live')
            useDeviceStore.getState().setDeviceID('developer', 'device-2')

            const finish = await sentIds()
            useDeviceStore.getState().setDeviceID('developer', 'device-3')

            expect(await finish()).toEqual({
                poll: 'device-2',
                confirm: {
                    scope: { chainId: 'algorand', networkId: 'testnet' },
                    deviceId: 'device-3',
                    signRequestIds: ['sr-1'],
                },
                cancel: 'device-3',
            })
        })

        it('falls back to the stored id when the deployment has none', async () => {
            useDeviceStore.getState().setDeviceID('live', 'device-live')

            const finish = await sentIds()

            expect(await finish()).toEqual({
                poll: 'device-1',
                confirm: expect.objectContaining({ deviceId: 'device-1' }),
                cancel: 'device-1',
            })
        })
    })

    // Cancel-on-disconnect: a handoff whose WC session is gone can never be
    // delivered, so the next poll short-circuits it to a terminal error (which
    // auto-declines the backend request) instead of waiting for threshold.
    describe('peer session liveness', () => {
        it('short-circuits a handoff whose peer session is gone', async () => {
            const handoff = makeHandoff('sr-1', { recovery })
            useWalletConnectHandoffsStore.getState().register(handoff)

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        isPeerSessionAlive: () => false,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )
            expect(mocks.resolveHandoffOutcome).toHaveBeenCalledWith(
                expect.objectContaining({
                    outcome: {
                        kind: 'error',
                        reason: { kind: 'session-disconnected' },
                    },
                }),
            )
            expect(mocks.classifyHandoffPoll).not.toHaveBeenCalled()
        })

        it('classifies normally while the peer session is alive', async () => {
            const handoff = makeHandoff('sr-1', { recovery })
            useWalletConnectHandoffsStore.getState().register(handoff)

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        isPeerSessionAlive: () => true,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.classifyHandoffPoll).toHaveBeenCalled(),
            )
            expect(mocks.resolveHandoffOutcome).not.toHaveBeenCalled()
        })

        it('skips the liveness check for handoffs without WC recovery context', async () => {
            // A webview/deeplink handoff has no WC session to be alive.
            const handoff = makeHandoff('sr-1', { recovery: undefined })
            useWalletConnectHandoffsStore.getState().register(handoff)

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        isPeerSessionAlive: () => false,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.classifyHandoffPoll).toHaveBeenCalled(),
            )
            expect(mocks.resolveHandoffOutcome).not.toHaveBeenCalled()
        })
    })

    // The injected cancelRequest closure is the only thing that terminalizes
    // the proposer's backend record on a failed handoff (the inbox reads
    // backend status), so verify it wires the poll's proposer address through
    // to a 'declined' addSignature call.
    describe('cancelRequest closure', () => {
        const resolveArgsOf = (call: number) =>
            mocks.resolveHandoffOutcome.mock.calls[call][0] as {
                cancelRequest: () => Promise<void>
            }

        it('declines the proposer request read from the poll detail', async () => {
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', proposer_address: 'PROPOSER_ADDR' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'no-transactions' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            await resolveArgsOf(0).cancelRequest()

            expect(mocks.addSignature).toHaveBeenCalledWith(
                { chainId: 'algorand', networkId: 'testnet' },
                'sr-1',
                [
                    {
                        address: 'PROPOSER_ADDR',
                        response: 'declined',
                        device_id: 'device-1',
                    },
                ],
            )
        })

        it('reports a past-threshold failure as undeliverable', async () => {
            // Nothing can terminalize this record client-side, so the UI must
            // at least stop claiming "Submitting transaction…".
            const onUndeliverable = vi.fn()
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'ready', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'session-disconnected' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        onUndeliverable,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(onUndeliverable).toHaveBeenCalledWith('sr-1'),
            )
        })

        it('does not report undeliverable below threshold (the decline handles it)', async () => {
            const onUndeliverable = vi.fn()
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'pending', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'session-disconnected' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        onUndeliverable,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )
            expect(onUndeliverable).not.toHaveBeenCalled()
        })

        it('does not report undeliverable on a delivered ready outcome', async () => {
            const onUndeliverable = vi.fn()
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'ready', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'ready',
                assembledBytes: [new Uint8Array([1])],
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                        onUndeliverable,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )
            expect(onUndeliverable).not.toHaveBeenCalled()
        })

        it('skips the decline once the request has reached threshold', async () => {
            // A decline can't move a `ready`/`submitting` record off its status
            // — the backend accepts it but only marks the proposer's own
            // response declined, rendering as "all signatures collected" with
            // one signature failed. Sending it makes the state contradictory
            // without terminalizing anything.
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'ready', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'session-disconnected' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            await resolveArgsOf(0).cancelRequest()

            expect(mocks.addSignature).not.toHaveBeenCalled()
        })

        it('declines while the request is still below threshold', async () => {
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', status: 'pending', proposer_address: 'PROPOSER' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'session-disconnected' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            await resolveArgsOf(0).cancelRequest()

            expect(mocks.addSignature).toHaveBeenCalledTimes(1)
        })

        it('falls back to the handoff proposer address when the poll omits it', async () => {
            // The with-signatures schema declares proposer_address optional
            // and some deployments echo null — without the pinned fallback the
            // cancel silently no-ops and the request stays pending forever.
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1', proposer_address: null },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'session-disconnected' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(
                    makeHandoff('sr-1', { proposerAddress: 'PINNED_ADDR' }),
                )

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            await resolveArgsOf(0).cancelRequest()

            expect(mocks.addSignature).toHaveBeenCalledWith(
                { chainId: 'algorand', networkId: 'testnet' },
                'sr-1',
                [
                    {
                        address: 'PINNED_ADDR',
                        response: 'declined',
                        device_id: 'device-1',
                    },
                ],
            )
        })

        it('skips the decline when neither the poll nor the handoff has a proposer address', async () => {
            mocks.getSignRequestsWithSignatures.mockResolvedValue([
                { id: 'sr-1' },
            ])
            mocks.classifyHandoffPoll.mockReturnValue({
                kind: 'error',
                reason: { kind: 'no-transactions' },
            })
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))

            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                        delivery,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            await resolveArgsOf(0).cancelRequest()

            expect(mocks.addSignature).not.toHaveBeenCalled()
        })
    })

    it('does not deliver while the poll says keep-polling', async () => {
        mocks.classifyHandoffPoll.mockReturnValue({ kind: 'keep-polling' })
        useWalletConnectHandoffsStore.getState().register(makeHandoff('sr-1'))

        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: true,
                    messages,
                    delivery,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(mocks.classifyHandoffPoll).toHaveBeenCalled(),
        )
        expect(mocks.resolveHandoffOutcome).not.toHaveBeenCalled()
    })

    it('does not poll while the app is backgrounded', async () => {
        useWalletConnectHandoffsStore.getState().register(makeHandoff('sr-1'))

        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: false,
                    messages,
                    delivery,
                }),
            { wrapper },
        )

        const queries = queryClient.getQueryCache().getAll()
        expect(queries).toHaveLength(1)
        expect(queries[0].isDisabled()).toBe(true)
        expect(mocks.getSignRequestsWithSignatures).not.toHaveBeenCalled()
    })

    it('starts polling a handoff registered after mount', async () => {
        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: true,
                    messages,
                    delivery,
                }),
            { wrapper },
        )
        expect(mocks.getSignRequestsWithSignatures).not.toHaveBeenCalled()

        act(() => {
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))
        })

        await waitFor(() =>
            expect(mocks.getSignRequestsWithSignatures).toHaveBeenCalled(),
        )
    })

    it('prunes resolved guard entries when their handoff leaves the registry', async () => {
        // Covers the resolvedRef pruning branch: after a terminal outcome is
        // delivered, the handoff stays in resolvedRef. When the registry
        // unregisters it, the next effect run must drop the stale entry so
        // a re-registration with the same id would be re-pollable.
        mocks.classifyHandoffPoll.mockReturnValue({
            kind: 'soft-reject',
            reason: 'declined',
        })
        const handoff = makeHandoff('sr-1')
        useWalletConnectHandoffsStore.getState().register(handoff)

        renderHook(
            () =>
                useWalletConnectHandoffResolver({
                    isAppActive: true,
                    messages,
                    delivery,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
        )

        // Unregister the handoff and confirm the effect re-runs without
        // re-delivering. The internal resolvedRef pruning path runs as
        // part of this effect re-run.
        act(() => {
            useWalletConnectHandoffsStore.getState().unregister('sr-1')
        })

        // Re-registering the SAME id after pruning must allow the resolver
        // to fire again (proving the stale guard was dropped).
        act(() => {
            useWalletConnectHandoffsStore
                .getState()
                .register(makeHandoff('sr-1'))
        })

        await waitFor(() =>
            expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(2),
        )
    })

    it('delivers each terminal outcome only once across repeated polls', async () => {
        mocks.classifyHandoffPoll.mockReturnValue({
            kind: 'soft-reject',
            reason: 'declined',
        })
        useWalletConnectHandoffsStore.getState().register(makeHandoff('sr-1'))
        vi.useFakeTimers()
        try {
            renderHook(
                () =>
                    useWalletConnectHandoffResolver({
                        isAppActive: true,
                        messages,
                    }),
                { wrapper },
            )

            await vi.waitFor(() =>
                expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1),
            )

            // A second poll cycle must not re-deliver — the resolved guard holds.
            await vi.advanceTimersByTimeAsync(3000)
            expect(mocks.resolveHandoffOutcome).toHaveBeenCalledTimes(1)
        } finally {
            vi.useRealTimers()
        }
    })
})
