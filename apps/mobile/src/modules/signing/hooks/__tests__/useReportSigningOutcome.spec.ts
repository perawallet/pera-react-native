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
import { act, renderHook } from '@test-utils/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@perawallet/wallet-core-shared'
import type {
    SignRequest,
    SigningLifecycleEvent,
} from '@perawallet/wallet-core-signing'

const { mocks } = vi.hoisted(() => ({
    mocks: {
        track: vi.fn(),
        hasConsentHeld: vi.fn(() => true),
        publish: (_event: unknown): void => {},
    },
}))
vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<object>()),
    track: mocks.track,
    watchConsent: () => mocks.hasConsentHeld,
}))
vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<object>()),
    useSigningEvent: (
        _predicate: unknown,
        handler: (event: unknown) => void,
    ) => {
        mocks.publish = handler
    },
}))

import { useReportSigningOutcome } from '../useReportSigningOutcome'

const requestFrom = (sourceType: string, id = 'r1') =>
    ({
        id,
        type: 'transactions',
        sourceType,
        chainId: 'ethereum',
        txs: [],
        sourceMetadata: { name: 'Secret', url: 'https://dapp.example/path' },
    }) as unknown as SignRequest

const publish = (event: object) =>
    act(() => mocks.publish(event as SigningLifecycleEvent))
const start = (request: SignRequest) => publish({ type: 'started', request })
const signed = { type: 'signed' }
let hook: { current: ReturnType<typeof useReportSigningOutcome> }

describe('useReportSigningOutcome', () => {
    beforeEach(() => {
        mocks.track.mockClear()
        mocks.hasConsentHeld.mockReturnValue(true)
        hook = renderHook(() => useReportSigningOutcome()).result
    })

    it.each([
        ['approved', { type: 'completed', result: signed }],
        ['rejected', { type: 'rejected' }],
        ['failed', { type: 'rejected', error: new Error('x') }],
        ['failed', { type: 'failed', error: new Error('x') }],
    ])(
        'reports a dApp request as %s, and nothing about the dApp',
        (result, event) => {
            const request = requestFrom('walletconnect')
            start(request)
            publish({ ...event, request })

            expect(mocks.track.mock.calls).toEqual([
                ['dapp_sign', { result, chain_id: 'ethereum' }],
            ])
        },
    )

    it('reports a failure once, though dismissing it announces it again', () => {
        const request = requestFrom('injected')
        const error = new Error('x')
        start(request)
        publish({ type: 'failed', request, error })
        publish({ type: 'rejected', request, error })

        expect(mocks.track).toHaveBeenCalledTimes(1)
    })

    it.each(['local', 'deeplink', 'multisig-cosign'])(
        'ignores a %s request, which no dApp sent',
        sourceType => {
            const request = requestFrom(sourceType)
            start(request)
            publish({ type: 'rejected', request })

            expect(mocks.track).not.toHaveBeenCalled()
        },
    )

    it('ignores a request it did not see start', () => {
        publish({ type: 'rejected', request: requestFrom('walletconnect') })

        expect(mocks.track).not.toHaveBeenCalled()
    })

    it('reports an answer given ahead of its event once', () => {
        const request = { ...requestFrom('injected'), transportId: 'c1' }
        start(request as SignRequest)
        act(() => hook.current.reportAnswer('other', 'failed'))
        expect(mocks.track).not.toHaveBeenCalled()

        act(() => hook.current.reportAnswer('c1', 'failed'))
        publish({ type: 'completed', result: signed, request })

        expect(mocks.track.mock.calls).toEqual([
            ['dapp_sign', { result: 'failed', chain_id: 'ethereum' }],
        ])
    })

    it('reports nothing for a request answered after consent ended', () => {
        const request = requestFrom('walletconnect')
        start(request)
        mocks.hasConsentHeld.mockReturnValue(false)
        publish({ type: 'rejected', request })

        expect(mocks.track).not.toHaveBeenCalled()
    })

    it.each([
        [
            { type: 'completed', result: signed },
            ['gift_card_complete', { chain_id: 'ethereum' }],
        ],
        [{ type: 'rejected' }, ['gift_card_fail', { reason: 'cancelled' }]],
        [
            {
                type: 'rejected',
                error: new AppError('x', { reportCode: 'evm.timeout' }),
            },
            ['gift_card_fail', { reason: 'network' }],
        ],
    ])('reports how a gift card payment ended', (event, call) => {
        const request = requestFrom('gift-card')
        start(request)
        publish({ ...event, request })

        expect(mocks.track.mock.calls).toEqual([call])
    })

    it('does not count a payment its co-signers still have to approve', () => {
        const request = requestFrom('gift-card')
        start(request)
        publish({ type: 'completed', result: { type: 'proposed' }, request })

        expect(mocks.track).not.toHaveBeenCalled()
    })
})
