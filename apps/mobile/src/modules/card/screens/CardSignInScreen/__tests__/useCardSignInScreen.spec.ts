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

import { renderHook, act } from '@test-utils/render'
import { waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CardEvent } from '@analytics'

const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }))
vi.mock('@analytics', async () => {
    const actual = await vi.importActual<object>('@analytics')
    return { ...actual, trackEvent: mockTrackEvent }
})

let mockRouteParams:
    | { email?: string; finishesRegistration?: boolean }
    | undefined
vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return { ...actual, useRoute: () => ({ params: mockRouteParams }) }
})

const mockMutateAsync = vi.fn()
const mockSetOnboardingStep = vi.fn()
// Default: the account already created its on-chain card, so a token lands on Home.
const mockEscrowCardAddress: { value: string | null } = { value: 'ESCROW_CARD' }
const mockSendOtpMutateAsync = vi.fn()
const mockRestoreMutateAsync = vi.fn()
vi.mock('@perawallet/wallet-core-card', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-card')
    >('@perawallet/wallet-core-card')
    return {
        ...actual,
        useCardLoginMutation: () => ({
            mutate: vi.fn(),
            mutateAsync: mockMutateAsync,
            isPending: false,
            isError: false,
            isSuccess: false,
            isPaused: false,
            error: null,
            data: null,
            reset: vi.fn(),
        }),
        getCardOnboardingProgress: () => ({
            contactVerificationId: 'mock-contact-id',
            countryIso: 'GB',
            onboardingStep: 'PHONE_VERIFY',
        }),
        setCardOnboardingStep: (step: unknown) => mockSetOnboardingStep(step),
        isEscrowCardCreated: () => mockEscrowCardAddress.value !== null,
        useRestoreEscrowCardMutation: () => ({
            mutate: vi.fn(),
            mutateAsync: mockRestoreMutateAsync,
            isPending: false,
            isError: false,
            isSuccess: false,
            isPaused: false,
            error: null,
            data: null,
            reset: vi.fn(),
        }),
        useSendLoginOtpMutation: () => ({
            mutate: vi.fn(),
            mutateAsync: mockSendOtpMutateAsync,
            isPending: false,
            isError: false,
            isSuccess: false,
            error: null,
            data: null,
            reset: vi.fn(),
        }),
    }
})

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => [
        { chains: { algorand: { address: 'ACCOUNT_A' } } },
        { chains: { algorand: { address: 'ACCOUNT_B' } } },
    ],
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
}))

const mockNavigate = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ navigate: mockNavigate }),
}))

const mockInfoToast = vi.fn()
const mockErrorToast = vi.fn()
const mockSuccessToast = vi.fn()
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        infoToast: mockInfoToast,
        errorToast: mockErrorToast,
        successToast: mockSuccessToast,
        showToast: vi.fn(),
    }),
}))

vi.mock('@hooks/useLanguage')

import { CardOwnerMismatchError } from '@perawallet/wallet-core-card'
import { useCardSignInScreen } from '../useCardSignInScreen'

describe('useCardSignInScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockRouteParams = undefined
        mockEscrowCardAddress.value = 'ESCROW_CARD'
    })

    it('starts with an invalid form, idle, and no OTP step', () => {
        const { result } = renderHook(() => useCardSignInScreen())

        expect(result.current.isValid).toBe(false)
        expect(result.current.isSubmitting).toBe(false)
        expect(result.current.isOtpRequired).toBe(false)
        expect(result.current.isOtpValid).toBe(false)
    })

    it('does not attempt to log in while the form is invalid', async () => {
        const { result } = renderHook(() => useCardSignInScreen())

        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('opens the forgot-password flow with the typed email', () => {
        const { result } = renderHook(() => useCardSignInScreen())

        act(() => {
            result.current.handleForgotPassword()
        })

        expect(mockTrackEvent).toHaveBeenCalledWith(
            CardEvent.RecoverForgotPassword,
        )
        // Empty form: no email is handed over.
        expect(mockNavigate).toHaveBeenCalledWith('CardForgotPassword', {
            email: undefined,
        })
        expect(mockInfoToast).not.toHaveBeenCalled()
    })

    it('tracks the sign-in submit on the credentials pass', async () => {
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())

        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockTrackEvent).toHaveBeenCalledWith(CardEvent.RecoverSignIn)
    })

    it('lands a fully set-up account (token + escrow card) on the wallet home', async () => {
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockNavigate).toHaveBeenCalledWith('TabBar', {
            screen: 'Home',
            params: { screen: 'PeraCardAccount' },
        })
        expect(mockRestoreMutateAsync).not.toHaveBeenCalled()
        // A plain sign-in never links a stashed consent set.
        expect(mockMutateAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                linkConsent: false,
                onboardingEmail: undefined,
            }),
        )
    })

    it('asks the login to link the consent for the onboarding email when the sign-in finishes this registration', async () => {
        mockRouteParams = {
            email: 'user@example.com',
            finishesRegistration: true,
        }
        mockMutateAsync.mockResolvedValue({
            accessToken: null,
            userId: 'user-1',
            isOtpRequired: true,
            phoneNumber: null,
            phase: null,
            verificationState: null,
            isLinked: false,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockMutateAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                linkConsent: true,
                onboardingEmail: 'user@example.com',
            }),
        )
    })

    it('resumes the setup checklist when the account has a token but no on-chain card yet', async () => {
        // Registration complete is not setup complete: without an escrow card
        // the signing steps never ran, and only the checklist can start them.
        mockEscrowCardAddress.value = null
        mockRestoreMutateAsync.mockResolvedValue(null)
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockNavigate).toHaveBeenCalledWith('PeraCard', {
            screen: 'CardOnboarding',
            params: { screen: 'CardOnboardingStatus', params: {} },
        })
        expect(mockNavigate).not.toHaveBeenCalledWith('TabBar', {
            screen: 'Home',
            params: { screen: 'PeraCardAccount' },
        })
    })

    it('lands on the wallet home when the backend holds a card made on another device', async () => {
        mockEscrowCardAddress.value = null
        mockRestoreMutateAsync.mockResolvedValue('RESTORED_CARD')
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockRestoreMutateAsync).toHaveBeenCalledWith([
            'ACCOUNT_A',
            'ACCOUNT_B',
        ])
        expect(mockNavigate).toHaveBeenCalledWith('TabBar', {
            screen: 'Home',
            params: { screen: 'PeraCardAccount' },
        })
    })

    it('resumes the setup checklist when the linked card is not owned by the account on chain', async () => {
        mockEscrowCardAddress.value = null
        mockRestoreMutateAsync.mockRejectedValue(new CardOwnerMismatchError())
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockNavigate).toHaveBeenCalledWith('PeraCard', {
            screen: 'CardOnboarding',
            params: { screen: 'CardOnboardingStatus', params: {} },
        })
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('keeps a returning user on sign-in with an error when the card lookup fails', async () => {
        mockEscrowCardAddress.value = null
        mockRestoreMutateAsync.mockRejectedValue(new Error('network'))
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockNavigate).not.toHaveBeenCalled()
        expect(mockErrorToast).toHaveBeenCalled()
        expect(mockSuccessToast).not.toHaveBeenCalled()
    })

    it('retries only the card lookup after it failed, without signing in again', async () => {
        mockEscrowCardAddress.value = null
        mockRestoreMutateAsync
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce('RESTORED_CARD')
        mockMutateAsync.mockResolvedValue({
            accessToken: 'token',
            userId: 'user-1',
            isOtpRequired: false,
            phase: null,
            verificationState: null,
            isLinked: true,
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })
        await act(async () => {
            result.current.handleSignIn()
        })

        await act(async () => {
            result.current.handleSignIn()
        })

        expect(mockMutateAsync).toHaveBeenCalledTimes(1)
        expect(mockRestoreMutateAsync).toHaveBeenCalledTimes(2)
        expect(mockSuccessToast).toHaveBeenCalledTimes(1)
        expect(mockNavigate).toHaveBeenCalledWith('TabBar', {
            screen: 'Home',
            params: { screen: 'PeraCardAccount' },
        })
    })

    it('keeps the OTP submit gated until the code is complete', () => {
        const { result } = renderHook(() => useCardSignInScreen())

        act(() => {
            result.current.onChangeOtp('123')
        })
        expect(result.current.isOtpValid).toBe(false)

        act(() => {
            result.current.onChangeOtp('123456')
        })
        expect(result.current.isOtpValid).toBe(true)
    })

    describe('mid-onboarding resume routing', () => {
        // Writes credentials straight into the form store — no inputs are
        // rendered in a hook test, so this is the sign-in lever.
        const signIn = async (result: {
            current: ReturnType<typeof useCardSignInScreen>
        }) => {
            act(() => {
                Object.assign(result.current.control._formValues, {
                    email: 'user@example.com',
                    password: 'hunter2hunter22!',
                })
            })
            await act(async () => {
                result.current.handleSignIn()
            })
        }

        const midOnboarding = (
            phase: string,
            verificationState: string | null,
        ) => ({
            accessToken: null,
            userId: 'user-1',
            isOtpRequired: false,
            phase,
            verificationState,
            isLinked: false,
        })

        it('resumes on the KYC entry once every form is in but KYC never ran', async () => {
            mockMutateAsync.mockResolvedValue(
                midOnboarding('MAILING_ADDRESS', 'UNVERIFIED'),
            )
            const { result } = renderHook(() => useCardSignInScreen())

            await signIn(result)

            expect(mockNavigate).toHaveBeenCalledWith('PeraCard', {
                screen: 'CardOnboarding',
                params: { screen: 'CardOnboardingVerification' },
            })
            expect(mockSetOnboardingStep).toHaveBeenCalledWith('VERIFICATION')
        })

        it('resumes on the personal details form the server is waiting for', async () => {
            mockMutateAsync.mockResolvedValue(
                midOnboarding('PERSONAL_INFORMATION', 'UNVERIFIED'),
            )
            const { result } = renderHook(() => useCardSignInScreen())

            await signIn(result)

            expect(mockNavigate).toHaveBeenCalledWith('PeraCard', {
                screen: 'CardOnboarding',
                params: { screen: 'CardOnboardingPersonalDetails' },
            })
            expect(mockSetOnboardingStep).toHaveBeenCalledWith(
                'PERSONAL_DETAILS',
            )
        })

        it('sends a rejected user to the status checklist', async () => {
            mockMutateAsync.mockResolvedValue(
                midOnboarding('PHYSICAL_ADDRESS', 'REJECTED'),
            )
            const { result } = renderHook(() => useCardSignInScreen())

            await signIn(result)

            expect(mockNavigate).toHaveBeenCalledWith('PeraCard', {
                screen: 'CardOnboarding',
                params: { screen: 'CardOnboardingStatus', params: {} },
            })
            expect(mockSetOnboardingStep).toHaveBeenCalledWith('VERIFICATION')
        })

        it('shows the failure toast when login returns neither token, code, nor phase', async () => {
            mockMutateAsync.mockResolvedValue({
                accessToken: null,
                userId: null,
                isOtpRequired: false,
                phase: null,
                verificationState: null,
                isLinked: false,
            })
            const { result } = renderHook(() => useCardSignInScreen())

            await signIn(result)

            expect(mockErrorToast).toHaveBeenCalledWith(
                'peraCard.sign_in.error_title',
                'peraCard.sign_in.error_body',
            )
            expect(mockNavigate).not.toHaveBeenCalled()
        })
    })

    describe('OTP destination hint', () => {
        const signInRequiringOtp = async (phoneNumber: unknown) => {
            mockMutateAsync.mockResolvedValue({
                accessToken: null,
                userId: 'user-1',
                isOtpRequired: true,
                phoneNumber,
                phase: null,
                verificationState: null,
                isLinked: true,
            })
            const { result } = renderHook(() => useCardSignInScreen())
            act(() => {
                Object.assign(result.current.control._formValues, {
                    email: 'user@example.com',
                    password: 'hunter2hunter22!',
                })
            })
            await act(async () => {
                result.current.handleSignIn()
            })
            return result
        }

        it('logs in once when auto-submit and the done key both fire for the same code', async () => {
            const result = await signInRequiringOtp('+905551234567')
            mockMutateAsync.mockClear()
            mockMutateAsync.mockResolvedValue({
                accessToken: 'token',
                userId: 'user-1',
                isOtpRequired: false,
                phoneNumber: null,
                phase: null,
                verificationState: null,
                isLinked: true,
            })

            await act(async () => {
                result.current.handleSignIn('123456')
                result.current.handleSignIn('123456')
            })

            expect(mockMutateAsync).toHaveBeenCalledTimes(1)
            expect(result.current.otpError).toBeUndefined()
        })

        it('masks the number Baanx sent the code to', async () => {
            const result = await signInRequiringOtp('+905551234567')

            expect(result.current.isOtpRequired).toBe(true)
            expect(result.current.otpPhone).toBe('••••4567')
        })

        // Without a destination the screen falls back to copy that does not
        // name one, so null has to reach it rather than an empty string.
        it('is null when login names no destination', async () => {
            const result = await signInRequiringOtp(null)

            expect(result.current.otpPhone).toBeNull()
        })
    })

    it('does not request a resend before a login has required OTP', async () => {
        // The OTP endpoint is keyed on the login's userId; without one (no
        // isOtpRequired login yet) resend must be a no-op, not a bad request.
        const { result } = renderHook(() => useCardSignInScreen())

        await act(async () => {
            result.current.handleResendOtp()
        })

        expect(mockSendOtpMutateAsync).not.toHaveBeenCalled()
    })

    it('shows the locked account instead of a password error when Baanx locks it', async () => {
        mockMutateAsync.mockRejectedValue({
            response: { status: 403 },
            data: { message: 'Account locked. Contact support@baanx.com' },
        })
        const { result } = renderHook(() => useCardSignInScreen())
        act(() => {
            Object.assign(result.current.control._formValues, {
                email: 'user@example.com',
                password: 'hunter2hunter22!',
            })
        })

        await act(async () => {
            result.current.handleSignIn()
        })

        await waitFor(() => expect(result.current.isAccountLocked).toBe(true))
        expect(result.current.errors.password).toBeUndefined()
    })
})
