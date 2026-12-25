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
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type Mock,
} from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { deploymentOf } from '@perawallet/wallet-core-config'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import {
    signingEventBus,
    type SignRequest,
    type SigningLifecycleEvent,
} from '@perawallet/wallet-core-signing'
import type { WatchActionEvent } from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    createQueryClientWrapper,
    createTestQueryClient,
} from '@test-utils/render'
import type { WatchRequestSummary } from '../../protocol'
import type { SummaryContext } from '../../summarize'
import { useWidgetWipeStore } from '@modules/widgets'
import { useWatchActionHandler } from '../useWatchActionHandler'

const state = vi.hoisted(() => ({
    pending: [] as unknown[],
    isPastApproval: vi.fn(),
    currentActorRef: null as unknown,
    inFlightCosigns: vi.fn(),
    signAndSendRequest: vi.fn(),
    rejectRequest: vi.fn(),
    networkId: 'mainnet',
    dispatch: vi.fn(),
    localCosignersOf: vi.fn(),
    summarizeMultisigRequest: vi.fn(),
    summarizeDappRequest: vi.fn(),
    getSignRequestDetail: vi.fn(),
    addSignature: vi.fn(),
    invalidate: vi.fn(),
    deviceId: vi.fn(),
    capableChainId: vi.fn(),
    priceAlertMutation: vi.fn(),
    toggleAssetPriceAlertAsync: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-signing', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-signing')),
    useSigningRequest: () => ({
        pendingSignRequests: state.pending,
        currentRequest: state.pending[0],
        currentActorRef: state.currentActorRef,
        signAndSendRequest: state.signAndSendRequest,
        rejectRequest: state.rejectRequest,
    }),
    isSignRequestPending: (id: string) =>
        state.pending.some(request => (request as { id: string }).id === id),
    isSignRequestPastApproval: (id: string) => state.isPastApproval(id),
}))

vi.mock('@perawallet/wallet-core-multisig', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-multisig')),
    getSignRequestDetail: state.getSignRequestDetail,
    mapSignRequest: (response: unknown) => response,
    // Posts through `state.addSignature` so the specs see the payload the real
    // mutation sends, and refreshes only on success, as it does.
    useDeclineSignRequestForAddressesMutation: ({
        onSuccess,
    }: { onSuccess?: () => void } = {}) => ({
        declineAsync: async ({
            scope,
            deviceId,
            signRequestId,
            addresses,
        }: {
            scope: unknown
            deviceId: string
            signRequestId: string
            addresses: string[]
        }) => {
            const response = await state.addSignature(
                scope,
                signRequestId,
                addresses.map(address => ({
                    address,
                    response: 'declined',
                    device_id: deviceId,
                })),
            )
            onSuccess?.()
            return response
        },
    }),
}))

vi.mock('@perawallet/wallet-core-messages', () => ({
    useInboxQueryOptions: () => ({
        queryOptions: { queryKey: ['inbox', 'device-1'] },
        isUnavailableOnNetwork: false,
    }),
    useInboxInvalidator: () => ({ invalidate: state.invalidate }),
}))

vi.mock('@perawallet/wallet-core-device', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-device')),
    useDeploymentDeviceID: (deployment: unknown) => state.deviceId(deployment),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useToggleAssetPriceAlertMutation: (options: unknown) =>
        state.priceAlertMutation(options),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-chain-shared')),
    useSelectedScope: (chainId: string) => ({
        chainId,
        networkId: state.networkId,
    }),
}))

vi.mock('@hooks/useCapableChainIds', () => ({
    useCapableChainId: (capability: string) => state.capableChainId(capability),
}))

vi.mock('@modules/multisig', () => ({
    useMultisigCosignDispatch: () => state.dispatch,
    localCosignersOf: state.localCosignersOf,
    getInFlightCosignAddresses: state.inFlightCosigns,
}))

vi.mock('../../summarize', () => ({
    summarizeMultisigRequest: state.summarizeMultisigRequest,
    summarizeDappRequest: state.summarizeDappRequest,
}))

const CONTEXT = {
    accounts: [],
    contacts: [],
    fallbackMultisigChainId: 'algorand',
    strings: {},
    locale: 'en',
    isPrivacyMode: false,
} as SummaryContext

vi.mock('../useWatchSummaryContext', () => ({
    useWatchSummaryContext: () => CONTEXT,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' }

const watch = () =>
    getProvider().watch as unknown as {
        onAction: Mock<
            (listener: (event: WatchActionEvent) => void) => () => void
        >
        respond: Mock<(actionId: string, body: string) => Promise<void>>
    }

let listener: (event: WatchActionEvent) => void = () => {}
const unsubscribe = vi.fn()

const emit = (event: WatchActionEvent) =>
    act(() => {
        listener(event)
    })

const fire = (body: unknown, actionId = 'action-1', receivedAt = Date.now()) =>
    emit({
        actionId,
        body: typeof body === 'string' ? body : JSON.stringify(body),
        receivedAt,
    })

const replyTo = async (actionId = 'action-1') => {
    await waitFor(() =>
        expect(
            watch().respond.mock.calls.filter(([id]) => id === actionId),
        ).toHaveLength(1),
    )
    const [, body] = watch().respond.mock.calls.find(([id]) => id === actionId)!
    return JSON.parse(body) as { outcome: string }
}

const publish = (type: SigningLifecycleEvent['type'], request: unknown) =>
    act(() => {
        signingEventBus.publish({
            type,
            request,
            result: {},
        } as unknown as SigningLifecycleEvent)
    })

const summary = (digest: string | null): WatchRequestSummary => ({
    id: 'request',
    source: 'multisig',
    createdAt: 0,
    title: 'Request',
    accountName: null,
    dappName: null,
    sharedAccountAddress: null,
    amount: null,
    approval:
        digest === null
            ? null
            : {
                  digest,
                  fromName: 'Main',
                  fromAddress: 'AAAA…AAAA',
                  toName: null,
                  toAddress: 'BBBB…BBBB',
                  fee: '0.001 ALGO',
              },
})

const DETAIL = { id: 'sr-1', status: 'pending' } as MultisigSignRequest

const dappRequest = (id: string) =>
    ({
        id,
        type: 'transactions',
        sourceType: 'walletconnect',
        txs: [],
    }) as unknown as SignRequest

const local = (address: string): WalletAccount => ({
    id: `local-${address}`,
    name: address,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const renderHandler = () => {
    const queryClient = createTestQueryClient()
    const rendered = renderHook(() => useWatchActionHandler(), {
        wrapper: createQueryClientWrapper(queryClient),
    })
    return { ...rendered, queryClient }
}

describe('useWatchActionHandler', () => {
    beforeEach(() => {
        listener = () => {}
        watch().onAction.mockImplementation(next => {
            listener = next
            return unsubscribe
        })
        watch().respond.mockReset()
        watch().respond.mockResolvedValue(undefined)
        state.networkId = 'mainnet'
        CONTEXT.isPrivacyMode = false
        useWidgetWipeStore.getState().endWipe()
        state.pending = []
        state.currentActorRef = null
        for (const mock of [
            state.isPastApproval,
            state.inFlightCosigns,
            state.signAndSendRequest,
            state.rejectRequest,
            state.dispatch,
            state.localCosignersOf,
            state.summarizeMultisigRequest,
            state.summarizeDappRequest,
            state.getSignRequestDetail,
            state.addSignature,
            state.invalidate,
            state.deviceId,
            state.capableChainId,
            state.priceAlertMutation,
            state.toggleAssetPriceAlertAsync,
            unsubscribe,
        ]) {
            mock.mockReset()
        }
        state.getSignRequestDetail.mockResolvedValue(DETAIL)
        state.summarizeMultisigRequest.mockResolvedValue(summary('digest-1'))
        state.summarizeDappRequest.mockResolvedValue(summary('digest-1'))
        state.dispatch.mockReturnValue({
            kind: 'dispatched',
            requestIds: ['sr-1:A'],
        })
        state.inFlightCosigns.mockReturnValue(new Set())
        state.isPastApproval.mockReturnValue(false)
        state.localCosignersOf.mockReturnValue({
            chainId: 'algorand',
            localKey: [local('A')],
            hasHardware: false,
        })
        state.addSignature.mockResolvedValue({})
        state.deviceId.mockReturnValue('device-1')
        state.capableChainId.mockReturnValue('algorand')
        state.priceAlertMutation.mockReturnValue({
            toggleAssetPriceAlertAsync: state.toggleAssetPriceAlertAsync,
            isUnavailableOnNetwork: false,
        })
        state.toggleAssetPriceAlertAsync.mockResolvedValue(undefined)
    })

    afterEach(() => {
        signingEventBus.__resetForTests()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    describe('approve, multisig', () => {
        const approve = (digest = 'digest-1', actionId = 'action-1') =>
            fire(
                { type: 'approve', requestId: 'multisig:sr-1', digest },
                actionId,
            )

        it('replies changed when the multisig digest no longer matches', async () => {
            state.summarizeMultisigRequest.mockResolvedValue(
                summary('digest-2'),
            )
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it('replies changed when the multisig request is no longer actionable', async () => {
            state.summarizeMultisigRequest.mockResolvedValue(null)
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it('replies changed when the fresh summary has nothing to approve', async () => {
            state.summarizeMultisigRequest.mockResolvedValue(summary(null))
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it('replies changed when the fresh request cannot be summarized', async () => {
            state.summarizeMultisigRequest.mockRejectedValue(new Error('boom'))
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it('replies failed when the request cannot be read', async () => {
            state.getSignRequestDetail.mockRejectedValue(new Error('offline'))
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'failed' })
            expect(state.summarizeMultisigRequest).not.toHaveBeenCalled()
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it.each([
            { kind: 'needsSheet', chainId: 'algorand' },
            { kind: 'notActionable' },
        ])('replies openPhone when the dispatch gives $kind', async result => {
            state.dispatch.mockReturnValue(result)
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
        })

        it('replies openPhone when someone else is already signing', async () => {
            state.dispatch.mockReturnValue({
                kind: 'dispatched',
                requestIds: [],
            })
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
        })

        it('replies openPhone without dispatching once the time is up', async () => {
            let now = 1000
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            state.getSignRequestDetail.mockImplementation(async () => {
                now += 15_000
                return DETAIL
            })
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it('shares one dispatch between two approves for the same request', async () => {
            const cosign = { id: 'sr-1:A' }
            state.pending = [cosign]
            renderHandler()

            await approve('digest-1', 'action-1')
            await approve('digest-1', 'action-2')
            await waitFor(() => expect(state.dispatch).toHaveBeenCalled())
            await publish('awaiting-user', cosign)
            await publish('completed', cosign)

            expect(await replyTo('action-1')).toEqual({ outcome: 'done' })
            expect(await replyTo('action-2')).toEqual({ outcome: 'done' })
            expect(state.dispatch).toHaveBeenCalledTimes(1)
            expect(state.dispatch).toHaveBeenCalledWith(DETAIL)
            expect(state.getSignRequestDetail).toHaveBeenCalledTimes(1)
            expect(state.getSignRequestDetail).toHaveBeenCalledWith(
                SCOPE,
                'device-1',
                'sr-1',
            )
            expect(state.signAndSendRequest).toHaveBeenCalledWith(cosign)
        })

        it('checks a later approve afresh once the first settles', async () => {
            state.summarizeMultisigRequest.mockResolvedValue(
                summary('digest-2'),
            )
            renderHandler()
            await approve('digest-1', 'action-1')
            expect(await replyTo('action-1')).toEqual({ outcome: 'changed' })

            await approve('digest-2', 'action-2')
            await waitFor(() => expect(state.dispatch).toHaveBeenCalled())
            await publish('completed', { id: 'sr-1:A' })

            expect(await replyTo('action-2')).toEqual({ outcome: 'done' })
            expect(state.getSignRequestDetail).toHaveBeenCalledTimes(2)
        })

        it('answers changed to a second approve with another digest while the first is in flight', async () => {
            const cosign = { id: 'sr-1:A' }
            state.pending = [cosign]
            renderHandler()
            await approve('digest-1', 'action-1')
            await waitFor(() => expect(state.dispatch).toHaveBeenCalled())

            await approve('digest-2', 'action-2')

            expect(await replyTo('action-2')).toEqual({ outcome: 'changed' })
            await publish('awaiting-user', cosign)
            await publish('completed', cosign)
            expect(await replyTo('action-1')).toEqual({ outcome: 'done' })
            expect(state.dispatch).toHaveBeenCalledTimes(1)
            expect(state.getSignRequestDetail).toHaveBeenCalledTimes(1)
        })

        it('signs nothing at a gate reached past the deadline, before the timer fires', async () => {
            const cosign = { id: 'sr-1:A' }
            state.pending = [cosign]
            vi.setSystemTime(0)
            state.summarizeMultisigRequest.mockImplementation(async () => {
                // Leaves the timer half a second of real time.
                vi.setSystemTime(14_500)
                return summary('digest-1')
            })
            const subscribe = vi.spyOn(signingEventBus, 'subscribe')
            renderHandler()
            await approve()
            await waitFor(() => expect(subscribe).toHaveBeenCalled())

            vi.setSystemTime(15_000)
            await publish('awaiting-user', cosign)

            expect(watch().respond).not.toHaveBeenCalled()
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })
    })

    describe('the 15 s budget', () => {
        const approveAt = (receivedAt: number) =>
            fire(
                {
                    type: 'approve',
                    requestId: 'multisig:sr-1',
                    digest: 'digest-1',
                },
                'action-1',
                receivedAt,
            )

        // The read takes the clock from 100 s to `readEndsAt`.
        const readUntil = (readEndsAt: number) => {
            vi.setSystemTime(100_000)
            state.getSignRequestDetail.mockImplementation(async () => {
                vi.setSystemTime(readEndsAt)
                return DETAIL
            })
        }

        it('counts from the native arrival: 14 s spent leaves about 1 s', async () => {
            const cosign = { id: 'sr-1:A' }
            state.pending = [cosign]
            readUntil(100_900)
            renderHandler()

            await approveAt(86_000)
            await waitFor(() => expect(state.dispatch).toHaveBeenCalled())
            await publish('completed', cosign)

            expect(await replyTo()).toEqual({ outcome: 'done' })
        })

        it('replies openPhone without dispatching once that last second is gone', async () => {
            readUntil(101_000)
            renderHandler()

            await approveAt(86_000)

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })

        it.each([
            ['missing', undefined],
            ['not finite', Number.NaN],
        ])(
            'counts from when JS saw the action when the arrival stamp is %s',
            async (_label, receivedAt) => {
                const cosign = { id: 'sr-1:A' }
                state.pending = [cosign]
                readUntil(114_000)
                renderHandler()

                await emit({
                    actionId: 'action-1',
                    body: JSON.stringify({
                        type: 'approve',
                        requestId: 'multisig:sr-1',
                        digest: 'digest-1',
                    }),
                    receivedAt: receivedAt as number,
                })
                await waitFor(() => expect(state.dispatch).toHaveBeenCalled())
                await publish('completed', cosign)

                expect(await replyTo()).toEqual({ outcome: 'done' })
            },
        )

        it('never stretches the budget for an arrival stamp ahead of the JS clock', async () => {
            readUntil(115_000)
            renderHandler()

            await approveAt(160_000)

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.dispatch).not.toHaveBeenCalled()
        })
    })

    describe('approve, dApp', () => {
        const approve = (requestId = 'r-1', digest = 'digest-1') =>
            fire({ type: 'approve', requestId: `dapp:${requestId}`, digest })

        it('approves the queue head and replies done once it completes', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            renderHandler()

            await approve()
            await waitFor(() =>
                expect(state.summarizeDappRequest).toHaveBeenCalledWith(
                    CONTEXT,
                    request,
                    expect.any(Number),
                ),
            )
            await publish('awaiting-user', request)
            await publish('completed', request)

            expect(await replyTo()).toEqual({ outcome: 'done' })
            expect(state.signAndSendRequest).toHaveBeenCalledWith(request)
        })

        it('approves only the very request it summarized', async () => {
            let now = 0
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            const subscribe = vi.spyOn(signingEventBus, 'subscribe')
            const request = dappRequest('r-1')
            state.pending = [request]
            state.summarizeDappRequest.mockImplementation(async () => {
                // Leaves half a second to wait, so the reply is the timeout's.
                now = 14_500
                return summary('digest-1')
            })
            const { rerender } = renderHandler()

            await approve()
            await waitFor(() => expect(subscribe).toHaveBeenCalled())
            const swapped = {
                ...dappRequest('r-1'),
                txs: [{ note: 'different' }],
            } as unknown as SignRequest
            state.pending = [swapped]
            rerender()
            await publish('awaiting-user', swapped)

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('signs nothing at a gate reached past the deadline, before the timer fires', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            vi.setSystemTime(0)
            state.summarizeDappRequest.mockImplementation(async () => {
                // Leaves the timer half a second of real time.
                vi.setSystemTime(14_500)
                return summary('digest-1')
            })
            const subscribe = vi.spyOn(signingEventBus, 'subscribe')
            renderHandler()
            await approve()
            await waitFor(() => expect(subscribe).toHaveBeenCalled())

            vi.setSystemTime(15_000)
            await publish('awaiting-user', request)

            expect(watch().respond).not.toHaveBeenCalled()
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies openPhone for a dApp request that is not the queue head', async () => {
            const request = dappRequest('r-1')
            state.pending = [dappRequest('r-0'), request]
            renderHandler()

            await approve()
            await publish('awaiting-user', request)

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies changed when the request has left the queue', async () => {
            state.pending = [dappRequest('r-0')]
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.summarizeDappRequest).not.toHaveBeenCalled()
        })

        it('replies changed for a queued request the watch never lists', async () => {
            state.pending = [
                { ...dappRequest('r-1'), sourceType: 'multisig-cosign' },
            ]
            renderHandler()

            await approve()

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies changed when the dApp digest no longer matches', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            state.summarizeDappRequest.mockResolvedValue(summary('digest-2'))
            renderHandler()

            await approve()
            await publish('awaiting-user', request)

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies changed when the fresh summary has nothing to approve', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            state.summarizeDappRequest.mockResolvedValue(summary(null))
            renderHandler()

            await approve()
            await publish('awaiting-user', request)

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies changed when the request cannot be summarized', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            state.summarizeDappRequest.mockRejectedValue(new Error('boom'))
            renderHandler()

            await approve()
            await publish('awaiting-user', request)

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.signAndSendRequest).not.toHaveBeenCalled()
        })

        it('replies rejected when the request is rejected on the phone', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            renderHandler()

            await approve()
            await waitFor(() =>
                expect(state.summarizeDappRequest).toHaveBeenCalled(),
            )
            await publish('rejected', request)

            expect(await replyTo()).toEqual({ outcome: 'rejected' })
        })
    })

    describe('reject', () => {
        const reject = (requestId: string, actionId = 'action-1') =>
            fire({ type: 'reject', requestId }, actionId)

        const dropFromQueue = () => {
            state.rejectRequest.mockImplementation(() => {
                state.pending = []
            })
        }

        it('replies rejected once rejectRequest drops a queued dApp request', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            dropFromQueue()
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'rejected' })
            expect(state.rejectRequest).toHaveBeenCalledWith(request)
        })

        it('waits for the rejected event while the request has an actor', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            renderHandler()

            await reject('dapp:r-1')
            await waitFor(() => expect(state.rejectRequest).toHaveBeenCalled())
            expect(watch().respond).not.toHaveBeenCalled()
            await publish('rejected', request)

            expect(await replyTo()).toEqual({ outcome: 'rejected' })
        })

        it('replies openPhone when the rejection does not land in time', async () => {
            let now = 0
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            state.isPastApproval.mockImplementation(() => {
                now = 14_950
                return false
            })
            state.pending = [dappRequest('r-1')]
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.rejectRequest).toHaveBeenCalled()
        })

        it('replies openPhone without rejecting a request past its gate', async () => {
            state.pending = [dappRequest('r-1')]
            state.isPastApproval.mockReturnValue(true)
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.rejectRequest).not.toHaveBeenCalled()
        })

        it('leaves a request that failed while being sent to the phone', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            state.isPastApproval.mockReturnValue(true)
            state.currentActorRef = {
                getSnapshot: () => ({
                    matches: (value: string) => value === 'failed',
                    context: { failedDuringState: 'transporting' },
                }),
            }
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.rejectRequest).not.toHaveBeenCalled()
        })

        it('still rejects a request whose signing failed', async () => {
            const request = dappRequest('r-1')
            state.pending = [request]
            state.isPastApproval.mockReturnValue(true)
            state.currentActorRef = {
                getSnapshot: () => ({
                    matches: (value: string) => value === 'failed',
                    context: { failedDuringState: 'signing' },
                }),
            }
            dropFromQueue()
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'rejected' })
            expect(state.rejectRequest).toHaveBeenCalledWith(request)
        })

        it('replies changed when the dApp request has left the queue', async () => {
            renderHandler()

            await reject('dapp:r-1')

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.rejectRequest).not.toHaveBeenCalled()
        })

        it('declines every local cosigner on a multisig reject', async () => {
            state.localCosignersOf.mockReturnValue({
                chainId: 'algorand',
                localKey: [local('A'), local('B')],
                hasHardware: false,
            })
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'rejected' })
            expect(state.addSignature).toHaveBeenCalledWith(SCOPE, 'sr-1', [
                { address: 'A', response: 'declined', device_id: 'device-1' },
                { address: 'B', response: 'declined', device_id: 'device-1' },
            ])
            expect(state.invalidate).toHaveBeenCalled()
        })

        it('declines nothing in privacy mode, which hides the request', async () => {
            CONTEXT.isPrivacyMode = true
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('declines nothing when the network changed during the read', async () => {
            const { rerender } = renderHandler()
            state.getSignRequestDetail.mockImplementation(async () => {
                state.networkId = 'testnet'
                rerender()
                return DETAIL
            })

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'changed' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('replies openPhone to anything sent during a wipe', async () => {
            useWidgetWipeStore.getState().beginWipe()
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('replies failed when the decline fails', async () => {
            state.addSignature.mockRejectedValue(new Error('offline'))
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'failed' })
            expect(state.invalidate).not.toHaveBeenCalled()
        })

        it('replies openPhone when no local key can decline', async () => {
            state.localCosignersOf.mockReturnValue({
                chainId: 'algorand',
                localKey: [],
                hasHardware: false,
            })
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('replies openPhone without declining for the local keys alone beside a Ledger participant', async () => {
            state.localCosignersOf.mockReturnValue({
                chainId: 'algorand',
                localKey: [local('A')],
                hasHardware: true,
            })
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('replies openPhone without declining once the time is up', async () => {
            let now = 0
            vi.spyOn(Date, 'now').mockImplementation(() => now)
            state.getSignRequestDetail.mockImplementation(async () => {
                now = 15_000
                return DETAIL
            })
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('replies openPhone without declining while a cosign is in flight', async () => {
            const cosign = { id: 'sr-1:A' }
            state.pending = [cosign]
            state.inFlightCosigns.mockReturnValue(new Set(['A']))
            renderHandler()

            await reject('multisig:sr-1')

            expect(await replyTo()).toEqual({ outcome: 'openPhone' })
            expect(state.inFlightCosigns).toHaveBeenCalledWith([cosign], 'sr-1')
            expect(state.addSignature).not.toHaveBeenCalled()
        })

        it('shares one decline between two rejects for the same request', async () => {
            let finishDecline: (value: unknown) => void = () => {}
            state.addSignature.mockReturnValue(
                new Promise(resolve => {
                    finishDecline = resolve
                }),
            )
            renderHandler()
            await reject('multisig:sr-1', 'action-1')
            await waitFor(() => expect(state.addSignature).toHaveBeenCalled())

            await reject('multisig:sr-1', 'action-2')
            await act(async () => finishDecline({}))

            expect(await replyTo('action-1')).toEqual({ outcome: 'rejected' })
            expect(await replyTo('action-2')).toEqual({ outcome: 'rejected' })
            expect(state.addSignature).toHaveBeenCalledTimes(1)
        })

        it('replies openPhone to an approve while a decline is in flight', async () => {
            let finishDecline: (value: unknown) => void = () => {}
            state.addSignature.mockReturnValue(
                new Promise(resolve => {
                    finishDecline = resolve
                }),
            )
            renderHandler()
            await reject('multisig:sr-1', 'action-1')
            await waitFor(() => expect(state.addSignature).toHaveBeenCalled())

            await fire(
                {
                    type: 'approve',
                    requestId: 'multisig:sr-1',
                    digest: 'digest-1',
                },
                'action-2',
            )

            expect(await replyTo('action-2')).toEqual({
                outcome: 'openPhone',
            })
            expect(state.dispatch).not.toHaveBeenCalled()
            await act(async () => finishDecline({}))
            expect(await replyTo('action-1')).toEqual({ outcome: 'rejected' })
        })

        it('leaves a request alone while its approve is signing', async () => {
            state.pending = [{ id: 'sr-1:A' }]
            renderHandler()
            await fire(
                {
                    type: 'approve',
                    requestId: 'multisig:sr-1',
                    digest: 'digest-1',
                },
                'action-1',
            )
            await waitFor(() => expect(state.dispatch).toHaveBeenCalled())

            await reject('multisig:sr-1', 'action-2')

            expect(await replyTo('action-2')).toEqual({
                outcome: 'openPhone',
            })
            expect(state.addSignature).not.toHaveBeenCalled()
            await publish('completed', { id: 'sr-1:A' })
            expect(await replyTo('action-1')).toEqual({ outcome: 'done' })
        })
    })

    it.each([
        ['not json', '{'],
        ['an unknown type', { type: 'transfer' }],
        ['a missing digest', { type: 'approve', requestId: 'dapp:r-1' }],
        ['an unknown source', { type: 'reject', requestId: 'wallet:r-1' }],
    ])('replies failed for an unparseable body (%s)', async (_label, body) => {
        renderHandler()

        await fire(body)

        expect(await replyTo()).toEqual({ outcome: 'failed' })
        expect(state.signAndSendRequest).not.toHaveBeenCalled()
        expect(state.dispatch).not.toHaveBeenCalled()
    })

    describe('setPriceAlert', () => {
        const setPriceAlert = (isEnabled = true) =>
            fire({ type: 'setPriceAlert', assetId: '31566704', isEnabled })

        it('replies done after the toggle', async () => {
            renderHandler()

            await setPriceAlert()

            expect(await replyTo()).toEqual({ outcome: 'done' })
            expect(state.toggleAssetPriceAlertAsync).toHaveBeenCalledWith({
                assetID: '31566704',
                deviceId: 'device-1',
                enabled: true,
            })
            expect(state.capableChainId).toHaveBeenCalledWith('priceAlerts')
            expect(state.priceAlertMutation).toHaveBeenCalledWith({
                scope: SCOPE,
            })
            expect(state.deviceId).toHaveBeenCalledWith(
                deploymentOf(SCOPE as ChainScope),
            )
        })

        it('turns the alert off when the watch asks for it', async () => {
            renderHandler()

            await setPriceAlert(false)

            expect(await replyTo()).toEqual({ outcome: 'done' })
            expect(state.toggleAssetPriceAlertAsync).toHaveBeenCalledWith(
                expect.objectContaining({ enabled: false }),
            )
        })

        it('replies done only once the toggle has settled', async () => {
            let finishToggle: () => void = () => {}
            state.toggleAssetPriceAlertAsync.mockReturnValue(
                new Promise<void>(resolve => {
                    finishToggle = resolve
                }),
            )
            renderHandler()

            await setPriceAlert()
            await waitFor(() =>
                expect(state.toggleAssetPriceAlertAsync).toHaveBeenCalled(),
            )
            expect(watch().respond).not.toHaveBeenCalled()
            await act(async () => finishToggle())

            expect(await replyTo()).toEqual({ outcome: 'done' })
        })

        it('replies failed without a device id', async () => {
            state.deviceId.mockReturnValue(null)
            renderHandler()

            await setPriceAlert()

            expect(await replyTo()).toEqual({ outcome: 'failed' })
            expect(state.toggleAssetPriceAlertAsync).not.toHaveBeenCalled()
        })

        it.each(['../x', '', '12a', '-1', '1 2'])(
            'replies failed without toggling for the non-numeric asset id %j',
            async assetId => {
                renderHandler()

                await fire({ type: 'setPriceAlert', assetId, isEnabled: true })

                expect(await replyTo()).toEqual({ outcome: 'failed' })
                expect(state.toggleAssetPriceAlertAsync).not.toHaveBeenCalled()
            },
        )

        it('toggles the native asset, whose id is 0', async () => {
            renderHandler()

            await fire({ type: 'setPriceAlert', assetId: '0', isEnabled: true })

            expect(await replyTo()).toEqual({ outcome: 'done' })
            expect(state.toggleAssetPriceAlertAsync).toHaveBeenCalledWith(
                expect.objectContaining({ assetID: '0' }),
            )
        })

        it('replies failed when the chain has no price alerts', async () => {
            state.priceAlertMutation.mockReturnValue({
                toggleAssetPriceAlertAsync: state.toggleAssetPriceAlertAsync,
                isUnavailableOnNetwork: true,
            })
            renderHandler()

            await setPriceAlert()

            expect(await replyTo()).toEqual({ outcome: 'failed' })
            expect(state.toggleAssetPriceAlertAsync).not.toHaveBeenCalled()
        })

        it('replies failed when the toggle fails', async () => {
            state.toggleAssetPriceAlertAsync.mockRejectedValue(
                new Error('offline'),
            )
            renderHandler()

            await setPriceAlert()

            expect(await replyTo()).toEqual({ outcome: 'failed' })
        })
    })

    it('refetches the inbox on refresh', async () => {
        const { queryClient } = renderHandler()
        const refetch = vi
            .spyOn(queryClient, 'refetchQueries')
            .mockResolvedValue(undefined)

        await fire({ type: 'refresh' })

        expect(await replyTo()).toEqual({ outcome: 'done' })
        expect(refetch).toHaveBeenCalledWith(
            { queryKey: ['inbox', 'device-1'] },
            { throwOnError: true },
        )
    })

    it('replies failed when the refresh fails', async () => {
        const { queryClient } = renderHandler()
        vi.spyOn(queryClient, 'refetchQueries').mockRejectedValue(
            new Error('offline'),
        )

        await fire({ type: 'refresh' })

        expect(await replyTo()).toEqual({ outcome: 'failed' })
    })

    it('stops listening on unmount', () => {
        const { unmount } = renderHandler()

        unmount()

        expect(unsubscribe).toHaveBeenCalledTimes(1)
    })
})
