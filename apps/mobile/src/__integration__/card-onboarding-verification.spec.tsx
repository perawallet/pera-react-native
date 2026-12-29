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
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Linking } from 'react-native'
import {
    clearCardSession,
    OnboardingStep,
    setCardSession,
    useCardStore,
} from '@perawallet/wallet-core-card'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { CardOnboardingVerificationScreen } from '@modules/card/screens/CardOnboardingVerificationScreen'
import { CardOnboardingStatusScreen } from '@modules/card/screens/CardOnboardingStatusScreen'
import { CardSignInScreen } from '@modules/card/screens/CardSignInScreen'
import { mockOauthChain } from '@perawallet/wallet-core-card/test-handlers'

const CARD_SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const SESSION_URL = 'https://kyc.example/dev-session'

// KYC entry → setup-status checklist, with sign-in as the finalize fallback.
const renderFlow = () =>
    renderWithNavigation(
        CardOnboardingVerificationScreen,
        'CardOnboardingVerification',
        {
            additionalScreens: [
                {
                    name: 'CardOnboardingStatus',
                    component: CardOnboardingStatusScreen,
                },
                { name: 'CardSignIn', component: CardSignInScreen },
            ],
        },
    )

// The setup checklist on its own, for the Connect Funds states.
const renderStatus = () =>
    renderWithNavigation(CardOnboardingStatusScreen, 'CardOnboardingStatus')

const mockStartVerification = () =>
    server.use(
        http.post('*/v1/auth/register/verification', () =>
            HttpResponse.json({ sessionUrl: SESSION_URL }, { status: 200 }),
        ),
    )

const mockOnboardingDetails = (verificationState: string) =>
    server.use(
        http.get('*/v1/auth/register', () =>
            HttpResponse.json(
                {
                    id: 'mock-onboarding-id',
                    verificationState,
                    email: 'john@example.com',
                    phase: 'MAILING_ADDRESS',
                },
                { status: 200 },
            ),
        ),
    )

// An account Baanx created at the address step: signed in, with the verdict
// read from GET /v1/user.
const signInAs = async (verificationState: string) => {
    useCardStore.getState().setOnboardingStep(OnboardingStep.Completed)
    await setCardSession(
        {
            accessToken: 'test-access-token',
            refreshToken: '',
        },
        CARD_SCOPE,
    )
    server.use(
        http.get('*/v1/user', () =>
            HttpResponse.json(
                { id: 'user_123', verificationState },
                { status: 200 },
            ),
        ),
        // No card yet, which also settles the "card on another account" check.
        http.get('*/v1/card/status', () =>
            HttpResponse.json({ message: 'Not found' }, { status: 404 }),
        ),
    )
}

describe('Flow: Card onboarding — identity verification', () => {
    beforeEach(async () => {
        // A verified login in an earlier test leaves a session behind.
        await clearCardSession(CARD_SCOPE)
        const store = useCardStore.getState()
        store.resetState()
        store.setOnboardingId('mock-onboarding-id')
        store.setCountryIso('GB')
        // The router writes this when the last form is submitted.
        store.setOnboardingStep(OnboardingStep.Verification)
        vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
        vi.spyOn(Linking, 'canOpenURL').mockResolvedValue(true)
        // The sign-in fallback screen loads the registration settings.
        server.use(
            http.get('*/v1/auth/settings', () =>
                HttpResponse.json(
                    { countries: [], usStates: [] },
                    { status: 200 },
                ),
            ),
        )
    })
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('Given the KYC entry, when Verify is pressed, then the hosted KYC session opens in the browser', async () => {
        mockStartVerification()

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        await waitFor(() =>
            expect(Linking.openURL).toHaveBeenCalledWith(SESSION_URL),
        )
    })

    it('Given KYC reports PENDING, then the setup status shows the pending documents row', async () => {
        mockStartVerification()
        mockOnboardingDetails('PENDING')

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        // The poll confirms KYC reported back, so the checklist appears with
        // the documents row pending while Baanx reviews.
        await waitFor(() =>
            expect(screen.getByTestId('card-onboarding-status')).toBeTruthy(),
        )
        expect(
            screen.getByTestId('card-onboarding-status-pending-label'),
        ).toBeTruthy()
    })

    it('Given the forms are in but KYC never completed (UNVERIFIED), then the row prompts to verify', async () => {
        // An abandoned KYC must not read as submitted ("Pending").
        mockOnboardingDetails('UNVERIFIED')

        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-documents-verify'),
            ).toBeTruthy(),
        )
        // Not shown as submitted, and the details step reads as done.
        expect(
            screen.queryByTestId('card-onboarding-status-pending-label'),
        ).toBeNull()
        expect(
            screen.queryByTestId('card-onboarding-status-details-cta'),
        ).toBeNull()
    })

    it('Given a form is still owed, then the documents row is locked and Enter Your Details opens the form', async () => {
        useCardStore.getState().setOnboardingStep(OnboardingStep.Address)
        server.use(
            http.get('*/v1/auth/register', () =>
                HttpResponse.json(
                    {
                        id: 'mock-onboarding-id',
                        verificationState: 'UNVERIFIED',
                        phase: 'PHYSICAL_ADDRESS',
                    },
                    { status: 200 },
                ),
            ),
        )

        renderStatus()

        expect(
            await screen.findByTestId('card-onboarding-status-details-cta'),
        ).toBeTruthy()
        expect(
            screen.queryByTestId('card-onboarding-status-documents-verify'),
        ).toBeNull()
    })

    it('Given KYC verifies, then the login with the password from email verification creates the session and Connect Funds unlocks', async () => {
        await useCardStore.getState().setPassword('Correct-Horse-1234')
        let loginBody: Record<string, unknown> | undefined
        mockStartVerification()
        mockOnboardingDetails('VERIFIED')
        server.use(
            http.post('*/v1/auth/login', async ({ request }) => {
                loginBody = (await request.json()) as Record<string, unknown>
                return HttpResponse.json(
                    {
                        accessToken: 'login-token',
                        userId: 'user_1',
                        isOtpRequired: false,
                    },
                    { status: 200 },
                )
            }),
            ...mockOauthChain(),
            http.get('*/v1/user', () =>
                HttpResponse.json(
                    { id: 'user_1', verificationState: 'VERIFIED' },
                    { status: 200 },
                ),
            ),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-connect-cta'),
            ).toBeTruthy(),
        )
        expect(loginBody).toEqual({
            email: 'john@example.com',
            password: 'Correct-Horse-1234',
        })
        const state = useCardStore.getState()
        expect(state.onboardingStep).toBe(OnboardingStep.Completed)
        expect(state.cardUserId).toBe('user_1')
        expect(state.hasPassword).toBe(false)
    })

    it('Given the post-KYC login answers that the account is locked, then the checklist says so and never logs in again', async () => {
        await useCardStore.getState().setPassword('Correct-Horse-1234')
        const loginSpy = vi.fn()
        mockStartVerification()
        mockOnboardingDetails('VERIFIED')
        server.use(
            http.post('*/v1/auth/login', () => {
                loginSpy()
                return HttpResponse.json(
                    { message: 'Account locked. Contact support@baanx.com' },
                    { status: 403 },
                )
            }),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        expect(
            await screen.findByText(
                'peraCard.setup_status.documents_account_locked_body',
            ),
        ).toBeTruthy()
        expect(
            screen.queryByTestId('card-onboarding-status-documents-try-again'),
        ).toBeNull()
        expect(loginSpy).toHaveBeenCalledTimes(1)
        expect(useCardStore.getState().hasPassword).toBe(false)
    })

    it('Given the post-KYC login finds the account not created yet, then the checklist says the account is being set up, with no retry yet', async () => {
        await useCardStore.getState().setPassword('Correct-Horse-1234')
        const loginSpy = vi.fn()
        mockStartVerification()
        mockOnboardingDetails('VERIFIED')
        server.use(
            http.post('*/v1/auth/login', () => {
                loginSpy()
                return HttpResponse.json(
                    {
                        accessToken: null,
                        userId: 'user_1',
                        isOtpRequired: false,
                        phase: 'MAILING_ADDRESS',
                    },
                    { status: 200 },
                )
            }),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        expect(
            await screen.findByText(
                'peraCard.setup_status.documents_preparing_body',
            ),
        ).toBeTruthy()
        expect(
            screen.getByTestId('card-onboarding-status-pending-label')
                .textContent,
        ).toBe('peraCard.setup_status.documents_preparing_label')
        // Try again only shows once setting up the account runs slow.
        expect(
            screen.queryByTestId('card-onboarding-status-documents-try-again'),
        ).toBeNull()
        expect(loginSpy).toHaveBeenCalledTimes(1)
    })

    it('Given KYC verifies but the password is gone, then sign-in opens with the email prefilled', async () => {
        mockStartVerification()
        mockOnboardingDetails('VERIFIED')
        const loginSpy = vi.fn()
        server.use(
            http.post('*/v1/auth/login', () => {
                loginSpy()
                return HttpResponse.json({}, { status: 400 })
            }),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        await waitFor(() =>
            expect(
                screen
                    .getByTestId('card-sign-in-email-input')
                    .getAttribute('value'),
            ).toBe('john@example.com'),
        )
        // Nothing to log in with, so no login is attempted.
        expect(loginSpy).not.toHaveBeenCalled()
        expect(useCardStore.getState().onboardingStep).not.toBe(
            OnboardingStep.Completed,
        )
    })

    describe('Given the onboarding record no longer resolves on a cold start', () => {
        const loginSpy = vi.fn<() => void>()
        beforeEach(() => {
            loginSpy.mockReset()
            server.use(
                http.get('*/v1/auth/register', () =>
                    HttpResponse.json(
                        { message: 'Invalid onboarding ID' },
                        { status: 404 },
                    ),
                ),
                http.post('*/v1/auth/login', () => {
                    loginSpy()
                    return HttpResponse.json({}, { status: 400 })
                }),
            )
        })

        const renderStatusWithSignIn = () =>
            renderWithNavigation(
                CardOnboardingStatusScreen,
                'CardOnboardingStatus',
                {
                    additionalScreens: [
                        { name: 'CardSignIn', component: CardSignInScreen },
                    ],
                },
            )

        it('when this device saw it verified, then sign-in opens to finish', async () => {
            useCardStore
                .getState()
                .setVerifiedOnboardingId('mock-onboarding-id')

            renderStatusWithSignIn()

            expect(
                await screen.findByTestId('card-sign-in-email-input'),
            ).toBeTruthy()
            expect(
                screen.queryByTestId('card-onboarding-status-documents-verify'),
            ).toBeNull()
            // The password didn't survive the restart, so there is nothing to log in with.
            expect(loginSpy).not.toHaveBeenCalled()
        })

        it('when this device never saw it verified, then the row offers a sign-in without claiming the identity is verified', async () => {
            renderStatusWithSignIn()

            expect(
                await screen.findByText(
                    'peraCard.setup_status.documents_record_missing_body',
                ),
            ).toBeTruthy()
            expect(screen.queryByTestId('card-sign-in-email-input')).toBeNull()
            expect(
                screen.queryByTestId('card-onboarding-status-documents-verify'),
            ).toBeNull()

            fireEvent.click(
                screen.getByTestId('card-onboarding-status-documents-sign-in'),
            )

            expect(
                await screen.findByTestId('card-sign-in-email-input'),
            ).toBeTruthy()
            expect(loginSpy).not.toHaveBeenCalled()
        })

        it('when a sign-in bridges a new onboarding id, then the same checklist polls the new record', async () => {
            // The old id is gone; the one the sign-in bridges is under review.
            server.use(
                http.get('*/v1/auth/register', ({ request }) => {
                    const onboardingId = new URL(request.url).searchParams.get(
                        'onboardingId',
                    )
                    return onboardingId === 'user-2'
                        ? HttpResponse.json(
                              {
                                  id: 'user-2',
                                  verificationState: 'PENDING',
                                  phase: 'MAILING_ADDRESS',
                              },
                              { status: 200 },
                          )
                        : HttpResponse.json(
                              { message: 'Invalid onboarding ID' },
                              { status: 404 },
                          )
                }),
            )
            renderStatusWithSignIn()
            expect(
                await screen.findByText(
                    'peraCard.setup_status.documents_record_missing_body',
                ),
            ).toBeTruthy()

            // What a mid-onboarding sign-in does before it returns here.
            act(() => {
                useCardStore.getState().setOnboardingId('user-2')
            })

            expect(
                await screen.findByTestId(
                    'card-onboarding-status-pending-label',
                ),
            ).toBeTruthy()
            expect(
                screen.queryByText(
                    'peraCard.setup_status.documents_record_missing_body',
                ),
            ).toBeNull()
        })
    })

    it('Given registration is incomplete, then the Connect Funds row stays inactive', () => {
        mockOnboardingDetails('PENDING')

        renderStatus()

        // Before registration completes there's no connect CTA — just the stub.
        expect(
            screen.getByTestId('card-onboarding-status-connect-funds'),
        ).toBeTruthy()
        expect(
            screen.queryByTestId('card-onboarding-status-connect-cta'),
        ).toBeNull()
    })

    it('Given a verified account, then the Connect a Pera Account button shows', async () => {
        await signInAs('VERIFIED')

        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-connect-cta'),
            ).toBeTruthy(),
        )
    })

    it('Given an account created before KYC, when Baanx refuses a second session, then the checklist stops asking to verify from scratch', async () => {
        await signInAs('UNVERIFIED')
        server.use(
            http.get('*/v1/user/verification', () =>
                HttpResponse.json(
                    { message: 'User verification is already in progress' },
                    { status: 409 },
                ),
            ),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        await waitFor(() =>
            expect(screen.getByTestId('card-onboarding-status')).toBeTruthy(),
        )
        expect(Linking.openURL).not.toHaveBeenCalled()
        // No claim that the documents are in (Baanx refuses for other reasons
        // too), no request to verify from scratch, and a way back into KYC.
        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-documents-continue'),
            ).toBeTruthy(),
        )
        expect(
            screen.queryByTestId('card-onboarding-status-documents-verify'),
        ).toBeNull()
        expect(
            screen.queryByTestId('card-onboarding-status-connect-cta'),
        ).toBeNull()
    })

    it('Given an account created before KYC, when Verify is pressed, then the session comes from the signed-in endpoint', async () => {
        await signInAs('UNVERIFIED')
        const preAuthStart = vi.fn()
        server.use(
            http.get('*/v1/user/verification', () =>
                HttpResponse.json({ sessionUrl: SESSION_URL }, { status: 200 }),
            ),
            http.post('*/v1/auth/register/verification', () => {
                preAuthStart()
                return HttpResponse.json(
                    { sessionUrl: SESSION_URL },
                    { status: 200 },
                )
            }),
        )

        renderFlow()
        fireEvent.click(screen.getByTestId('card-onboarding-verification-cta'))

        await waitFor(() =>
            expect(Linking.openURL).toHaveBeenCalledWith(SESSION_URL),
        )
        expect(preAuthStart).not.toHaveBeenCalled()
        // Baanx still reads UNVERIFIED after the documents go in, so the
        // checklist no longer asks to verify from scratch.
        expect(useCardStore.getState().hasStartedKyc).toBe(true)
    })

    it('Given KYC was started for an account, then the checklist says the documents may be under review and offers to continue', async () => {
        await signInAs('UNVERIFIED')
        useCardStore.getState().setHasStartedKyc(true)

        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-documents-continue'),
            ).toBeTruthy(),
        )
        expect(
            screen.queryByTestId('card-onboarding-status-documents-verify'),
        ).toBeNull()
        expect(
            screen.queryByTestId('card-onboarding-status-connect-cta'),
        ).toBeNull()
    })

    it('Given a completed registration whose session is gone, then the checklist asks for a sign-in and unlocks nothing', async () => {
        useCardStore.getState().setOnboardingStep(OnboardingStep.Completed)

        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-documents-sign-in'),
            ).toBeTruthy(),
        )
        expect(
            screen.queryByTestId('card-onboarding-status-connect-cta'),
        ).toBeNull()
    })

    it('Given a funding source is already connected, then the row shows it as done', async () => {
        await signInAs('VERIFIED')
        useCardStore
            .getState()
            .setConnectedFundingSourceAddress(
                'GD64YIY3TWGDMCNPP553DZPPR6LDUSFQOIJVFDPPXWEG3FVOJCCDBBHU5A',
            )

        renderStatus()

        await waitFor(() =>
            expect(
                screen.getByTestId('card-onboarding-status-connected-account'),
            ).toBeTruthy(),
        )
        // Connected: the CTA is replaced by the connected account + a Change link.
        expect(
            screen.queryByTestId('card-onboarding-status-connect-cta'),
        ).toBeNull()
        expect(
            screen.getByTestId('card-onboarding-status-change-account'),
        ).toBeTruthy()
    })
})
