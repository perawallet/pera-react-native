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
import {
    CARD_ISSUING_DELAYED_AFTER_MS,
    CardIssuanceState,
    FundingType,
    VerificationState,
} from '@perawallet/wallet-core-card'
import {
    setLateResultsAllowed,
    useLateResultsStore,
} from '@perawallet/wallet-core-device'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

const { track } = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@perawallet/wallet-core-device', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-device')),
    track,
}))

import { cardFunnel } from '../cardFunnel'

const calls = () => track.mock.calls

describe('cardFunnel', () => {
    beforeEach(() => {
        useLateResultsStore.getState().resetState()
        setLateResultsAllowed(true)
        track.mockClear()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it.each([
        ['cancelled', new UserRejectedSigningError(), undefined],
        [
            'unconfirmed',
            new SubmissionError(
                ['TX1'],
                'unknown-outcome',
                Object.assign(new Error('x'), { code: 'x' }),
            ),
            undefined,
        ],
        [
            'network',
            Object.assign(new Error('https://api/x timed out'), {
                name: 'TimeoutError',
            }),
            undefined,
        ],
        ['duplicate', new Error('x'), { status: 409 }],
        ['invalid', new Error('x'), { status: 422 }],
        ['server', { response: { status: 503 } }, undefined],
        ['unknown', new Error('jane@example.com is taken'), undefined],
    ])(
        'sends %s and never the text of the error',
        (reason, error, apiError) => {
            cardFunnel.failed('address', error, apiError)

            expect(calls()).toEqual([
                ['card_onboarding_fail', { step: 'address', reason }],
            ])
        },
    )

    it('says nothing about a card holder who never applied here', () => {
        cardFunnel.kycStateRead(VerificationState.Verified)
        cardFunnel.kycStateRead(VerificationState.Pending)
        cardFunnel.issuanceRead(CardIssuanceState.Ready)
        cardFunnel.issuanceRead(CardIssuanceState.VerificationRejected)

        expect(calls()).toEqual([])
    })

    it('reports each identity result once per check, but never a rejection', () => {
        cardFunnel.kycStarted()
        track.mockClear()

        cardFunnel.kycStateRead(VerificationState.Unverified)
        cardFunnel.kycStateRead(VerificationState.Pending)
        cardFunnel.kycStateRead(VerificationState.Pending)
        cardFunnel.kycStateRead(VerificationState.Rejected)
        cardFunnel.kycStateRead(VerificationState.Rejected)
        expect(calls()).toEqual([['card_kyc_result', { result: 'pending' }]])

        track.mockClear()
        cardFunnel.kycStarted()
        cardFunnel.kycStateRead(VerificationState.Verified)
        cardFunnel.kycStateRead(VerificationState.Pending)
        expect(calls()).toEqual([
            ['card_step', { step: 'verification' }],
            ['card_kyc_result', { result: 'verified' }],
        ])
    })

    it('reports the card as active once, and whether it was learned late', () => {
        vi.useFakeTimers()
        cardFunnel.created(FundingType.Auto)
        cardFunnel.issuanceRead(CardIssuanceState.Loading)
        expect(calls()).toEqual([['card_created', { funding_type: 'auto' }]])

        vi.advanceTimersByTime(CARD_ISSUING_DELAYED_AFTER_MS + 1)
        cardFunnel.issuanceRead(CardIssuanceState.Ready)
        cardFunnel.issuanceRead(CardIssuanceState.Ready)
        expect(calls().slice(1)).toEqual([
            ['card_active', { is_delayed: true }],
        ])
    })

    it('keeps no late result without consent', () => {
        setLateResultsAllowed(false)
        cardFunnel.kycStarted()
        cardFunnel.created(FundingType.Manual)
        setLateResultsAllowed(true)
        track.mockClear()

        cardFunnel.issuanceRead(CardIssuanceState.Ready)
        expect(calls()).toEqual([])
    })

    it('waits for the real verdict when the card state cannot be read', () => {
        cardFunnel.kycStarted()
        track.mockClear()

        cardFunnel.issuanceRead(CardIssuanceState.Unavailable)
        expect(calls()).toEqual([])

        cardFunnel.kycStateRead(VerificationState.Verified)
        expect(calls()).toEqual([['card_kyc_result', { result: 'verified' }]])
    })

    it('forgets a rejected check, so a later verified state is not credited to it', () => {
        cardFunnel.kycStarted()
        cardFunnel.kycStateRead(VerificationState.Rejected)
        track.mockClear()

        cardFunnel.kycStateRead(VerificationState.Verified)
        expect(calls()).toEqual([])
    })

    it('forgets every awaited result on a card sign-out', () => {
        cardFunnel.kycStarted()
        cardFunnel.created(FundingType.Auto)
        cardFunnel.forget()
        track.mockClear()

        cardFunnel.kycStateRead(VerificationState.Verified)
        cardFunnel.issuanceRead(CardIssuanceState.Ready)
        expect(calls()).toEqual([])
    })

    it('sends a deposit as a size range, never the amount', () => {
        cardFunnel.depositStarted('direct', new Decimal('60.1234'))
        cardFunnel.depositCompleted('direct')
        cardFunnel.depositFailed('swap', new UserRejectedSigningError())

        expect(JSON.stringify(calls())).not.toContain('60.1')
        expect(calls().map(([event]) => event)).toEqual([
            'card_deposit_start',
            'card_deposit_complete',
            'card_deposit_fail',
        ])
        expect(calls()[1][1]).toEqual({ method: 'direct' })
        expect(calls()[2][1]).toEqual({ method: 'swap', reason: 'cancelled' })
    })
})
