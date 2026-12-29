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
import { AppState, Linking, type AppStateStatus } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import {
    CardVerificationSessionNotReadyError,
    CardVerificationUnavailableError,
    hasCardSession,
    useCardStore,
    useOnboardingKycPoll,
    useStartVerificationMutation,
    VerificationState,
} from '@perawallet/wallet-core-card'
import { watchConsent } from '@perawallet/wallet-core-device'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    useCardErrorToast,
    useCardOnboardingLogout,
    useOpenCardSupport,
} from '@modules/card/hooks'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { isForegroundTransition } from '@utils/app-state'
import { cardFunnel } from '../../utils/cardFunnel'
import { useCardScope } from '../../hooks/useCardScope'

export type UseCardOnboardingVerificationScreenResult = {
    /** Start request in flight — disables the CTA and shows its spinner. */
    isBusy: boolean
    /** Baanx is still preparing the KYC link, which can take minutes. */
    isPreparingLink: boolean
    /** Opens the hosted KYC session in the system browser and starts polling. */
    handleVerify: () => void
    handleLogout: () => void
    handleOpenSupport: () => void
}

export const useCardOnboardingVerificationScreen =
    (): UseCardOnboardingVerificationScreenResult => {
        const scope = useCardScope()
        const { t } = useLanguage()
        const navigation = useAppNavigation()
        const { errorToast, infoToast } = useToast()
        const showError = useCardErrorToast({
            titleKey: i18nKey('peraCard.verification.error_title'),
            bodyKey: i18nKey('peraCard.verification.error_body'),
        })
        const { handleLogout } = useCardOnboardingLogout()
        const onboardingId = useCardStore(state => state.onboardingId)
        const setHasStartedKyc = useCardStore(state => state.setHasStartedKyc)
        // Leaving the screen stops the wait for the link, which rejects the
        // start; that is not a failure to report.
        const isMountedRef = useRef(true)
        useEffect(() => {
            // Set here too: StrictMode runs the cleanup once before the real mount.
            isMountedRef.current = true
            return () => {
                isMountedRef.current = false
            }
        }, [])
        // Polling starts only once a KYC session has been opened.
        const [hasStarted, setHasStarted] = useState(false)
        const [isPreparingLink, setIsPreparingLink] = useState(false)
        // Pause the 4 s poll while another screen covers this one; the
        // AppState listener below already refetches on refocus from the KYC session.
        const isFocused = useIsFocused()

        const startVerification = useStartVerificationMutation(scope)

        const {
            verificationState,
            isStateUnknown,
            hasPollTimedOut,
            restartPolling,
            refetch,
        } = useOnboardingKycPoll(scope, { enabled: hasStarted && isFocused })

        const handleVerify = useCallback(() => {
            // Set by email/verify; if missing, re-verify rather than start a
            // KYC session with an empty onboarding id. A session needs none.
            if (onboardingId === null && !hasCardSession(scope)) {
                errorToast(
                    t('peraCard.verification.error_title'),
                    t('peraCard.verification.error_body'),
                )
                navigation.navigate('CardOnboardingEmailVerify')
                return
            }
            // The session URL is single-use/time-limited, so every tap fetches
            // a fresh one rather than reopening the old.
            const startKyc = async () => {
                const hasConsentHeld = watchConsent()
                try {
                    const { sessionUrl } = await startVerification.mutateAsync({
                        onboardingId,
                        onPending: () => setIsPreparingLink(true),
                    })
                    // Guard before opening: a malformed/unopenable session URL
                    // must not arm the status poll — nothing was opened, so
                    // there is nothing to wait for.
                    const canOpen =
                        sessionUrl.startsWith('https://') &&
                        (await Linking.canOpenURL(sessionUrl))
                    if (!canOpen) {
                        if (hasConsentHeld()) {
                            cardFunnel.failed('verification', null)
                        }
                        errorToast(
                            t('peraCard.verification.error_title'),
                            t('peraCard.verification.open_link_error_body'),
                        )
                        return
                    }
                    // oxlint-disable-next-line pera/no-unvalidated-open-url -- httpsUrlSchema + https check above
                    await Linking.openURL(sessionUrl)
                    if (hasConsentHeld()) cardFunnel.kycStarted()
                    if (hasCardSession(scope)) setHasStartedKyc(true)
                    // A retry after a give-up starts a fresh session, so the
                    // poll budget starts over too.
                    restartPolling()
                    setHasStarted(true)
                } catch (error) {
                    if (!isMountedRef.current) return
                    if (error instanceof CardVerificationUnavailableError) {
                        // Baanx starts no second session once the documents
                        // are in, so the checklist stops asking to verify
                        // from scratch. It also refuses for other reasons,
                        // which its message names.
                        setHasStartedKyc(true)
                        infoToast(
                            t('peraCard.verification.unavailable_title'),
                            error.reason ??
                                t('peraCard.verification.unavailable_body'),
                        )
                        navigation.navigate('CardOnboardingStatus')
                        return
                    }
                    if (hasConsentHeld()) {
                        cardFunnel.failed('verification', error)
                    }
                    if (error instanceof CardVerificationSessionNotReadyError) {
                        errorToast(
                            t('peraCard.verification.error_title'),
                            t('peraCard.verification.link_not_ready_body'),
                        )
                        return
                    }
                    await showError(error)
                } finally {
                    setIsPreparingLink(false)
                }
            }
            void startKyc()
        }, [
            scope,
            startVerification,
            onboardingId,
            errorToast,
            infoToast,
            setHasStartedKyc,
            showError,
            restartPolling,
            navigation,
            t,
        ])

        const handleOpenSupport = useOpenCardSupport()

        // KYC reported back (submitted or decided, including a state we don't
        // model): continue on the setup status checklist. Abandoning the
        // browser leaves the state UNVERIFIED and the user here, with the
        // button still re-tappable.
        useEffect(() => {
            if (!hasStarted) return
            const hasReportedBack =
                isStateUnknown ||
                (verificationState !== null &&
                    verificationState !== VerificationState.Unverified)
            if (!hasReportedBack) return
            // Hand off to the status checklist, which takes over polling. Stop
            // ours so it doesn't keep refetching in the background while this
            // screen sits in the stack.
            setHasStarted(false)
            navigation.navigate('CardOnboardingStatus')
        }, [hasStarted, verificationState, isStateUnknown, navigation])

        // The poll gave up waiting for KYC to report back (repeated failures,
        // or a still-processing/abandoned session). Hand off to the setup
        // checklist rather than stranding the user here with a hard error: the
        // checklist keeps polling (so a late PENDING still lands automatically)
        // and, if the session really was abandoned, shows the "verify" row —
        // without forcing a fresh KYC session the way a re-tap here would.
        useEffect(() => {
            if (!hasStarted || !hasPollTimedOut) return
            setHasStarted(false)
            navigation.navigate('CardOnboardingStatus')
        }, [hasStarted, hasPollTimedOut, navigation])

        // When the user returns from the KYC browser session, refetch immediately
        // rather than waiting for the next poll tick. Refs keep the listener
        // stable so it isn't re-subscribed on every render.
        const previousAppState = useRef<AppStateStatus>(AppState.currentState)
        const isPollingRef = useRef(hasStarted)
        isPollingRef.current = hasStarted
        const refetchRef = useRef(refetch)
        refetchRef.current = refetch
        const navigationRef = useRef(navigation)
        navigationRef.current = navigation
        const scopeRef = useRef(scope)
        scopeRef.current = scope
        useEffect(() => {
            const subscription = AppState.addEventListener(
                'change',
                nextAppState => {
                    const wasForeground = isForegroundTransition(
                        previousAppState.current,
                        nextAppState,
                    )
                    previousAppState.current = nextAppState
                    if (!isPollingRef.current || !wasForeground) return
                    // Baanx keeps an account UNVERIFIED during the review, so
                    // no state change will ever hand a signed-in user over:
                    // coming back from the browser does.
                    if (hasCardSession(scopeRef.current)) {
                        setHasStarted(false)
                        navigationRef.current.navigate('CardOnboardingStatus')
                        return
                    }
                    void refetchRef.current()
                },
            )
            return () => subscription.remove()
        }, [])

        return {
            isBusy: startVerification.isPending,
            isPreparingLink,
            handleVerify,
            handleLogout,
            handleOpenSupport,
        }
    }
