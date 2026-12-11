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

import { useCallback, useRef, useState } from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import {
    getCardApiError,
    isInvalidInputError,
    useRequestPasswordResetMutation,
    useVerifyPasswordResetMutation,
} from '@perawallet/wallet-core-card'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { trackEvent, CardEvent } from '@analytics'
import { useCardErrorToast } from '@modules/card/hooks'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCountdown } from '@hooks/useCountdown'
import { useLanguage } from '@hooks/useLanguage'
import { useCardScope } from '../../hooks/useCardScope'
import { CARD_VERIFICATION_CODE_LENGTH } from '../cardVerificationConstants'
import type { PeraCardStackParamList } from '../../routes/types'

/** Seconds the user must wait before the reset code can be re-requested. */
const RESEND_COOLDOWN_SECONDS = 60

export type UseCardForgotPasswordVerifyScreenResult = {
    code: string
    /** The address the code was sent to, shown in the screen copy. */
    email: string
    onChangeCode: (text: string) => void
    isValid: boolean
    /** Set when a prior attempt rejected the code; shown inline on the input. */
    codeError?: string
    isSubmitting: boolean
    secondsRemaining: number
    canResend: boolean
    handleResend: () => void
    /**
     * `submittedCode` is passed by `PWCodeInput`'s `onComplete` (auto-submit),
     * carrying the just-completed value because `code` state hasn't
     * re-rendered yet. The button/keyboard call it with no arg.
     */
    handleVerify: (submittedCode?: string) => void
}

export const useCardForgotPasswordVerifyScreen =
    (): UseCardForgotPasswordVerifyScreenResult => {
        const scope = useCardScope()
        const { t } = useLanguage()
        const navigation = useAppNavigation()
        const route =
            useRoute<
                RouteProp<PeraCardStackParamList, 'CardForgotPasswordVerify'>
            >()
        const { email } = route.params
        const requestReset = useRequestPasswordResetMutation(scope)
        const verifyReset = useVerifyPasswordResetMutation(scope)
        const showError = useCardErrorToast({
            titleKey: i18nKey('peraCard.forgot_password.error_title'),
            bodyKey: i18nKey('peraCard.forgot_password.error_body'),
        })

        const [code, setCode] = useState('')
        const [hasCodeError, setHasCodeError] = useState(false)
        // Auto-starts armed: the previous screen just sent the code.
        const { secondsRemaining, isActive, restart } = useCountdown(
            RESEND_COOLDOWN_SECONDS,
        )

        const onChangeCode = useCallback(
            (text: string) => {
                setCode(text)
                // Editing clears the "code invalid" flag from a failed attempt.
                if (hasCodeError) setHasCodeError(false)
            },
            [hasCodeError],
        )

        // Depends on the stable `mutateAsync` (not the per-render mutation
        // object), matching the sign-in screen's pattern.
        const requestResetAsync = requestReset.mutateAsync
        const verifyResetAsync = verifyReset.mutateAsync

        const handleResend = useCallback(() => {
            // Blocked while a send OR the verify is in flight, so a fresh code
            // can't race the verification of the one being checked. The
            // cooldown re-arms only when the send succeeds.
            if (requestReset.isPending || verifyReset.isPending) return
            trackEvent(CardEvent.RecoverResetRequestCode)
            setHasCodeError(false)
            requestResetAsync({ email })
                .then(() => restart())
                .catch(async error => {
                    await showError(error)
                })
        }, [
            requestResetAsync,
            requestReset.isPending,
            verifyReset.isPending,
            email,
            restart,
            showError,
        ])

        // The keyboard done-key can fire again while the first verify is still
        // in flight, before `isPending` re-renders; a single-use code would 400
        // on the second attempt.
        const isVerifyingRef = useRef(false)
        const handleVerify = useCallback(
            (submittedCode?: string) => {
                if (isVerifyingRef.current) return
                const value = (submittedCode ?? code).trim()
                if (value.length !== CARD_VERIFICATION_CODE_LENGTH) return
                trackEvent(CardEvent.RecoverResetVerifyCode)
                isVerifyingRef.current = true
                const verify = async () => {
                    try {
                        const token = await verifyResetAsync({
                            email,
                            code: value,
                        })
                        navigation.navigate('CardForgotPasswordNewPassword', {
                            email,
                            token,
                        })
                    } catch (error) {
                        const apiError = await getCardApiError(error)
                        // A 400/422 is a wrong or expired code, shown inline;
                        // anything else (network, 5xx) gets the toast.
                        if (isInvalidInputError(apiError)) {
                            setHasCodeError(true)
                            return
                        }
                        await showError(error, apiError)
                    } finally {
                        isVerifyingRef.current = false
                    }
                }
                void verify()
            },
            [verifyResetAsync, code, email, navigation, showError],
        )

        return {
            code,
            email,
            onChangeCode,
            isValid: code.trim().length === CARD_VERIFICATION_CODE_LENGTH,
            codeError: hasCodeError
                ? t('peraCard.forgot_password.code_invalid')
                : undefined,
            isSubmitting: verifyReset.isPending,
            secondsRemaining,
            canResend: !isActive,
            handleResend,
            handleVerify,
        }
    }
