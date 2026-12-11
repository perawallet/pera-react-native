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

import { useCallback, useEffect, useRef, useState } from 'react'
import { useForm, type Control, type FieldErrors } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
    CardOwnerMismatchError,
    getCardApiError,
    isAccountLockedError,
    getCardOnboardingProgress,
    isEscrowCardCreated,
    isInvalidCredentialsError,
    isInvalidInputError,
    setCardOnboardingStep,
    signInSchema,
    useCardLoginMutation,
    useRestoreEscrowCardMutation,
    useSendLoginOtpMutation,
    type SignInFormValues,
} from '@perawallet/wallet-core-card'
import {
    useAllAccounts,
    chainAccountOf,
} from '@perawallet/wallet-core-accounts'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { trackEvent, CardEvent } from '@analytics'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { useCountdown } from '@hooks/useCountdown'
import { useRoute, type RouteProp } from '@react-navigation/native'
import { useCardScope } from '../../hooks/useCardScope'
import { useOpenCardSupport } from '../../hooks/useOpenCardSupport'
import type { PeraCardStackParamList } from '../../routes/types'
import { getOnboardingNextRoute } from '../../utils/onboardingRoute'
import { maskPhoneNumber } from '../../utils/phone'
import { CARD_VERIFICATION_CODE_LENGTH } from '../cardVerificationConstants'

/** Seconds the user must wait before the OTP code can be re-requested. */
const RESEND_COOLDOWN_SECONDS = 60

export type UseCardSignInScreenResult = {
    control: Control<SignInFormValues>
    errors: FieldErrors<SignInFormValues>
    isValid: boolean
    isSubmitting: boolean
    /** When true, login returned `isOtpRequired`; reveal the 2FA code input. */
    isOtpRequired: boolean
    /** Masked destination of the code, or null when Baanx did not name one. */
    otpPhone: Nullable<string>
    otpCode: string
    onChangeOtp: (text: string) => void
    isOtpValid: boolean
    /** Set when a prior OTP attempt was rejected; shown inline on the input. */
    otpError?: string
    secondsRemaining: number
    canResend: boolean
    handleResendOtp: () => void
    /**
     * `submittedOtp` is passed by `PWCodeInput`'s `onComplete` (auto-submit),
     * carrying the just-completed value because the `otpCode` state hasn't
     * re-rendered yet. The button/keyboard call it with no arg.
     */
    handleSignIn: (submittedOtp?: string) => void
    handleForgotPassword: () => void
    /** Baanx locked the account after repeated failed logins. */
    isAccountLocked: boolean
    handleOpenSupport: () => void
}

export const useCardSignInScreen = (): UseCardSignInScreenResult => {
    const scope = useCardScope()
    const { t } = useLanguage()
    const { errorToast, successToast } = useToast()
    const navigation = useAppNavigation()
    const login = useCardLoginMutation(scope)
    const sendOtp = useSendLoginOtpMutation(scope)
    const restoreEscrowCard = useRestoreEscrowCardMutation(scope)
    const accounts = useAllAccounts()

    const {
        control,
        handleSubmit,
        getValues,
        setValue,
        setError,
        formState: { isValid, errors },
    } = useForm<SignInFormValues>({
        resolver: zodResolver(signInSchema),
        mode: 'onChange',
        defaultValues: { email: '', password: '' },
    })

    const route = useRoute<RouteProp<PeraCardStackParamList, 'CardSignIn'>>()

    const finishesRegistration = route.params?.finishesRegistration ?? false
    // The prefilled email is the onboarding's own; the field stays editable.
    const onboardingEmail = finishesRegistration
        ? route.params?.email
        : undefined

    useEffect(() => {
        const email = route.params?.email
        if (email) setValue('email', email, { shouldValidate: true })
    }, [route.params?.email, setValue])

    const [isOtpRequired, setIsOtpRequired] = useState(false)
    const [isAccountLocked, setIsAccountLocked] = useState(false)
    const handleOpenSupport = useOpenCardSupport()
    // Where Baanx says it sent the code. Only the login response carries it, so
    // it has to be held from that call through to the OTP step.
    const [otpPhone, setOtpPhone] = useState<Nullable<string>>(null)
    // `userId` from the login attempt that required 2FA — /v1/auth/login/otp
    // is keyed on it for both the initial send and resends.
    const [otpUserId, setOtpUserId] = useState<Nullable<string>>(null)
    const [otpCode, setOtpCode] = useState('')
    const [hasOtpError, setHasOtpError] = useState(false)
    const [isEscrowLookupPending, setIsEscrowLookupPending] = useState(false)
    const { secondsRemaining, isActive, restart } = useCountdown(
        RESEND_COOLDOWN_SECONDS,
    )

    const onChangeOtp = useCallback(
        (text: string) => {
            setOtpCode(text)
            // Editing clears the "code invalid" flag from a failed attempt.
            if (hasOtpError) setHasOtpError(false)
        },
        [hasOtpError],
    )

    // Asks Baanx to send (or re-send) the 2FA code. Baanx does not send it on
    // its own when login returns `isOtpRequired` — this call is what triggers
    // the SMS. The resend cooldown arms only when the send succeeds; a failure
    // surfaces as a toast and leaves the button usable for an immediate retry.
    // Depends on the stable `mutateAsync` (not the per-render mutation object)
    // so the callback chain below isn't recreated every keystroke.
    const sendOtpAsync = sendOtp.mutateAsync
    const requestOtpCode = useCallback(
        (userId: string) => {
            sendOtpAsync({ userId })
                .then(() => restart())
                .catch(() => {
                    errorToast(
                        t('peraCard.sign_in.error_title'),
                        t('peraCard.sign_in.error_body'),
                    )
                })
        },
        [sendOtpAsync, restart, errorToast, t],
    )

    const restoreEscrowCardAsync = restoreEscrowCard.mutateAsync

    // Fully onboarded: a real access token is issued only once onboarding
    // completes and is persisted in the login mutation's `onSuccess`. Honor it
    // before any (possibly stale) `phase` so a completed account always lands
    // on Home rather than being sent back into the onboarding stack.
    //
    // Registration complete is not setup complete: the on-chain card is created
    // only through the checklist's signing steps, which a returning account may
    // never have run. Without an escrow card, resume the checklist so the card
    // gets created and bound, unless the backend already holds one made on
    // another device.
    const finishSignIn = useCallback(async () => {
        let hasEscrowCard = isEscrowCardCreated()
        if (!hasEscrowCard) {
            try {
                hasEscrowCard =
                    (await restoreEscrowCardAsync(
                        accounts.flatMap(
                            account =>
                                chainAccountOf(account, ALGORAND_CHAIN_ID)
                                    ?.address ?? [],
                        ),
                    )) !== null
            } catch (error) {
                // A failed lookup learned nothing; sending a returning user
                // into card creation could mint a second card. The session is
                // already stored, so a retry repeats only this lookup.
                if (!(error instanceof CardOwnerMismatchError)) {
                    setIsEscrowLookupPending(true)
                    errorToast(
                        t('peraCard.sign_in.error_title'),
                        t('peraCard.sign_in.error_body'),
                    )
                    return
                }
            }
        }
        setIsEscrowLookupPending(false)
        successToast(
            t('peraCard.sign_in.success_title'),
            t('peraCard.sign_in.success_body'),
        )
        if (!hasEscrowCard) {
            navigation.navigate('PeraCard', {
                screen: 'CardOnboarding',
                params: {
                    screen: 'CardOnboardingStatus',
                    params: {},
                },
            })
            return
        }
        navigation.navigate('TabBar', {
            screen: 'Home',
            params: { screen: 'PeraCardAccount' },
        })
    }, [
        restoreEscrowCardAsync,
        accounts,
        navigation,
        errorToast,
        successToast,
        t,
    ])

    // The login call handles both passes: the first (no `otp`) may come back
    // `isOtpRequired`, which triggers the OTP send and reveals the code input;
    // the second carries the code and completes the OAuth exchange. The session
    // is persisted inside the mutation's `onSuccess`.
    // The code input's auto-submit and the keyboard's done key can both fire
    // before `isPending` re-renders. A second login spends the single-use code
    // (flagging it invalid) and counts toward Baanx's lockout.
    const isLoggingInRef = useRef(false)
    const performLogin = useCallback(
        async (email: string, password: string, otp?: string) => {
            if (isLoggingInRef.current) return
            isLoggingInRef.current = true
            try {
                const result = await login.mutateAsync({
                    email,
                    password,
                    otpCode: otp,
                    linkConsent: finishesRegistration,
                    onboardingEmail,
                })

                // Credentials accepted but a 2FA code is required — ask Baanx
                // to send the code and reveal the input (the send arms the
                // resend cooldown when it succeeds). Without a userId the code
                // can never be requested, so surface an error instead of an
                // input no code will reach.
                if (result.isOtpRequired && !result.accessToken) {
                    if (!result.userId) {
                        errorToast(
                            t('peraCard.sign_in.error_title'),
                            t('peraCard.sign_in.error_body'),
                        )
                        return
                    }
                    setIsOtpRequired(true)
                    setOtpUserId(result.userId)
                    setOtpPhone(maskPhoneNumber(result.phoneNumber))
                    requestOtpCode(result.userId)
                    return
                }

                // Fully onboarded: a real access token is issued only once
                // onboarding completes and is persisted in the mutation's
                // `onSuccess`. Honor it before any (possibly stale) `phase` so a
                // completed account always lands on Home rather than being sent
                // back into the onboarding stack.
                if (result.accessToken) {
                    await finishSignIn()
                    return
                }

                // A non-null `phase` (with no token) means registration is
                // unfinished. Resume where the server is waiting, through the
                // same router the onboarding steps use.
                if (result.phase) {
                    const progress = getCardOnboardingProgress()
                    const { screen, step } = getOnboardingNextRoute({
                        phase: result.phase,
                        verificationState: result.verificationState,
                        countryIso: progress.countryIso,
                        localStep: progress.onboardingStep,
                        hasSession: false,
                        hasContactVerificationId:
                            progress.contactVerificationId !== null,
                    })
                    setCardOnboardingStep(step)
                    if (screen === 'CardOnboardingStatus') {
                        navigation.navigate('PeraCard', {
                            screen: 'CardOnboarding',
                            params: { screen, params: {} },
                        })
                        return
                    }
                    navigation.navigate('PeraCard', {
                        screen: 'CardOnboarding',
                        params: { screen },
                    })
                    return
                }

                // No token, no code, no phase — a genuine failure.
                errorToast(
                    t('peraCard.sign_in.error_title'),
                    t('peraCard.sign_in.error_body'),
                )
            } catch (error) {
                const apiError = await getCardApiError(error)
                // Checked first: a locked account can also answer 401/403,
                // and retrying it only keeps it locked.
                if (isAccountLockedError(apiError)) {
                    setIsAccountLocked(true)
                    return
                }
                // A rejected OTP submission: flag a bad code for a 400/422, else
                // a generic toast (network, 5xx).
                if (otp !== undefined) {
                    if (isInvalidInputError(apiError)) {
                        setHasOtpError(true)
                        return
                    }
                    errorToast(
                        t('peraCard.sign_in.error_title'),
                        t('peraCard.sign_in.error_body'),
                    )
                    return
                }
                // A rejected credentials submission is shown inline on the
                // password field.
                if (isInvalidCredentialsError(apiError)) {
                    setError('password', {
                        type: 'server',
                        message: t('peraCard.sign_in.invalid_credentials'),
                    })
                    return
                }
                errorToast(
                    t('peraCard.sign_in.error_title'),
                    t('peraCard.sign_in.error_body'),
                )
            } finally {
                isLoggingInRef.current = false
            }
        },
        [
            login,
            finishesRegistration,
            onboardingEmail,
            finishSignIn,
            navigation,
            setError,
            errorToast,
            requestOtpCode,
            t,
        ],
    )

    const handleSignIn = useCallback(
        (submittedOtp?: string) => {
            if (isEscrowLookupPending) {
                void finishSignIn()
                return
            }
            if (isOtpRequired) {
                const code = (submittedOtp ?? otpCode).trim()
                if (code.length !== CARD_VERIFICATION_CODE_LENGTH) return
                const { email, password } = getValues()
                void performLogin(email, password, code)
                return
            }
            trackEvent(CardEvent.RecoverSignIn)
            void handleSubmit(({ email, password }) =>
                performLogin(email, password),
            )()
        },
        [
            isEscrowLookupPending,
            finishSignIn,
            isOtpRequired,
            otpCode,
            getValues,
            handleSubmit,
            performLogin,
        ],
    )

    const handleResendOtp = useCallback(() => {
        // Re-issue the code through the dedicated OTP endpoint — no need to
        // re-run the whole login. The cooldown re-arms inside requestOtpCode
        // only if the send succeeds. Blocked while a send OR the OTP-carrying
        // login is in flight, so a fresh code can't race the verification of
        // the one being checked.
        if (!otpUserId || sendOtp.isPending || login.isPending) return
        // A fresh code is on its way — clear any "wrong code" error from the
        // prior attempt so the re-armed input starts clean.
        setHasOtpError(false)
        requestOtpCode(otpUserId)
    }, [otpUserId, sendOtp.isPending, login.isPending, requestOtpCode])

    const handleForgotPassword = useCallback(() => {
        trackEvent(CardEvent.RecoverForgotPassword)
        navigation.navigate('CardForgotPassword', {
            email: getValues().email || undefined,
        })
    }, [navigation, getValues])

    return {
        control,
        errors,
        isValid,
        isSubmitting: login.isPending || restoreEscrowCard.isPending,
        isOtpRequired,
        otpPhone,
        otpCode,
        onChangeOtp,
        isOtpValid: otpCode.trim().length === CARD_VERIFICATION_CODE_LENGTH,
        otpError: hasOtpError ? t('peraCard.sign_in.otp_invalid') : undefined,
        secondsRemaining,
        canResend: !isActive,
        handleResendOtp,
        handleSignIn,
        handleForgotPassword,
        isAccountLocked,
        handleOpenSupport,
    }
}
