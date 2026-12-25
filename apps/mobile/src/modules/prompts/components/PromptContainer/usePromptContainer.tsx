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
    useAnalyticsConsent,
    usePreferences,
} from '@perawallet/wallet-core-settings'
import { usePinCode, useSecurityStore } from '@perawallet/wallet-core-security'
import { useNeedsMigration } from '@perawallet/wallet-core-migrate'
import { useIsLockOverlayVisible } from '@modules/security'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import {
    type ReactElement,
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react'
import { PinSecurityPrompt } from '../PinSecurityPrompt/PinSecurityPrompt'
import {
    PinRequiredPrompt,
    PIN_REQUIRED_PROMPT_ID,
} from '@modules/prompts/components/PinRequiredPrompt'
import type { PromptViewProps } from '@modules/prompts/models'
import { useHasAccounts } from '@perawallet/wallet-core-accounts'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'
import {
    useTermsAcceptance,
    TermsAcceptancePrompt,
    TERMS_ACCEPTANCE_PROMPT_ID,
} from '@modules/onboarding'
import { UserPreferences } from '@constants/user-preferences'
import { readPendingWipe } from '@hooks/useDeleteAllData'
import { routeCapabilities } from '@routes/capabilities'
import { LONG_PROMPT_DISPLAY_DELAY } from '@constants/ui'
import { PromptPriority } from '@modules/prompts/constants'
import { usePromptStore } from '@modules/prompts/store'
import { useBannerPrompt } from '@modules/prompts/hooks/useBannerPrompt'
import {
    BannerPrompt,
    BANNER_PROMPT_ID,
} from '@modules/prompts/components/BannerPrompt'
import { useEarlierKeystorePrompt } from '@modules/prompts/hooks/useEarlierKeystorePrompt'
import {
    EarlierKeystorePrompt,
    EARLIER_KEYSTORE_PROMPT_ID,
} from '@modules/prompts/components/EarlierKeystorePrompt'
import { useLegacyQuantumPrompt } from '@modules/prompts/hooks/useLegacyQuantumPrompt'
import { LegacyQuantumPrompt } from '@modules/prompts/components/LegacyQuantumPrompt'
import { useBiometricsDisabledPrompt } from '@modules/prompts/hooks/useBiometricsDisabledPrompt'
import {
    BiometricsDisabledPrompt,
    BIOMETRICS_DISABLED_PROMPT_ID,
} from '@modules/prompts/components/BiometricsDisabledPrompt'
import {
    AnalyticsConsentPrompt,
    ANALYTICS_CONSENT_PROMPT_ID,
} from '@modules/prompts/components/AnalyticsConsentPrompt'
import { usePasskeyUnlockOfferPrompt } from '@modules/prompts/hooks/usePasskeyUnlockOfferPrompt'
import { PasskeyUnlockOfferPrompt } from '@modules/prompts/components/PasskeyUnlockOfferPrompt'

export type Prompt = {
    id: string
    priority: number
    /**
     * A gate must be answered before the app is usable (terms, a forced update
     * notice); a nudge can be worked around. The distinction drives two things.
     *
     * Gates hold bottom-sheet presentation from the moment they are due and
     * render with no delay, so there is no window in which the hold is on and
     * nothing is on screen. That window has to be closed rather than tolerated:
     * a sheet painting inside it is recorded as presented and then survives the
     * hold, and to the user the app just swallows a tap.
     *
     * Nudges hold only while actually on screen, so a sheet the user opened
     * deliberately still presents.
     */
    isGate: boolean
    /**
     * Renders edge to edge, without the container's safe-area padding. Banner
     * art covers the whole surface, so that padding shows as a frame around it;
     * a full-bleed prompt insets whatever chrome it needs itself.
     */
    isFullBleed?: boolean
    /** Content-sized and anchored to the bottom, like a bottom sheet. */
    isSheet?: boolean
    // Nullable: a prompt's own data can empty underneath it (a banner refetch
    // dropping the banner it was showing), and rendering nothing for that frame
    // while it asks to be dismissed beats asserting it cannot happen.
    component: (props: PromptViewProps) => Nullable<ReactElement>
}

/** A registry entry plus the condition that makes it due right now. */
type PromptCandidate = Prompt & {
    isDue: boolean
    /** Due on the welcome screen too, before the first account exists. */
    isBeforeAccounts?: boolean
    /** Shown even when its id was dismissed this session; `isDue` alone decides. */
    ignoresDismissal?: boolean
}

type UsePromptContainerResult = {
    hidePrompt: (id: string) => void
    dismissPrompt: (id: string) => void
    nextPrompt?: Prompt
}

export const usePromptContainer = (): UsePromptContainerResult => {
    const { getPreference, setPreference } = usePreferences()
    const { checkPinEnabled } = usePinCode()
    const isLegacyPinOwed = useSecurityStore(
        state => state.legacyPinImport === 'owed',
    )
    // An import that is still to run, or its splash's Retry, may read the PIN after all.
    const { isChecking, needsMigration } = useNeedsMigration()
    const isPinRequired = isLegacyPinOwed && !isChecking && !needsMigration
    const hasAccounts = useHasAccounts()
    const { needsAcceptance: needsTermsAcceptance } = useTermsAcceptance()
    const isLockOverlayVisible = useIsLockOverlayVisible()
    const setPresentationHeld = useBottomSheetStore(
        state => state.setPresentationHeld,
    )
    const isSheetOpen = useBottomSheetStore(state =>
        state.requests.some(request => request.isVisible),
    )
    const bannerPrompt = useBannerPrompt()
    const earlierKeystorePrompt = useEarlierKeystorePrompt()
    const legacyQuantumPrompt = useLegacyQuantumPrompt()
    const biometricsDisabledPrompt = useBiometricsDisabledPrompt()
    const passkeyUnlockOffer = usePasskeyUnlockOfferPrompt()
    const { consent: analyticsConsent } = useAnalyticsConsent()
    const [nextPrompt, setNextPrompt] = useState<Optional<Prompt>>(undefined)
    const dismissedIds = usePromptStore(state => state.dismissedIds)
    const dismiss = usePromptStore(state => state.dismiss)
    const hasPaidEntryDelay = usePromptStore(state => state.hasPaidEntryDelay)
    const markEntryDelayPaid = usePromptStore(state => state.markEntryDelayPaid)

    // Terms is an entry here rather than a special case checked first: one
    // ordered list is the whole point, and its priority already says it wins.
    const candidates = useMemo<PromptCandidate[]>(
        () => [
            {
                id: TERMS_ACCEPTANCE_PROMPT_ID,
                priority: PromptPriority.termsAcceptance,
                isGate: true,
                component: TermsAcceptancePrompt,
                // Version-based rather than a one-time preference: a bumped
                // terms version must re-prompt everyone.
                isDue: needsTermsAcceptance,
            },
            {
                // No `getPreference` guard: an imported "don't ask again" must
                // not leave the wallet open.
                id: PIN_REQUIRED_PROMPT_ID,
                priority: PromptPriority.pinRequired,
                isGate: true,
                isFullBleed: true,
                component: PinRequiredPrompt,
                isDue: routeCapabilities.pin && isPinRequired,
            },
            {
                // A gate so it is answered rather than worked around; until it
                // is, analytics stays off. Asked before the first account, or
                // people who leave during onboarding would never be counted.
                id: ANALYTICS_CONSENT_PROMPT_ID,
                priority: PromptPriority.analyticsConsent,
                isGate: true,
                isSheet: true,
                component: AnalyticsConsentPrompt,
                isDue: analyticsConsent === null,
                // The migration splash owns the screen until it is done.
                isBeforeAccounts: !isChecking && !needsMigration,
            },
            {
                // One entry, not one per auto-open mode: `force` and `select`
                // are the same surface under different rules, so the rank and
                // the gate flag follow the data rather than splitting the
                // component in two.
                id: BANNER_PROMPT_ID,
                priority: bannerPrompt.isForced
                    ? PromptPriority.forcedBanner
                    : PromptPriority.autoOpenBanner,
                isGate: bannerPrompt.isForced,
                isFullBleed: true,
                component: BannerPrompt,
                isDue: bannerPrompt.isDue,
                // The dismissed id may belong to an earlier `select` banner.
                ignoresDismissal: bannerPrompt.isForced,
            },
            {
                // Due again every launch until it is taken.
                id: EARLIER_KEYSTORE_PROMPT_ID,
                priority: PromptPriority.earlierKeystore,
                isGate: false,
                component: EarlierKeystorePrompt,
                isDue: earlierKeystorePrompt.isDue,
                // The last account may have been removed while its key was gone.
                isBeforeAccounts: !isChecking && !needsMigration,
            },
            {
                id: UserPreferences._securityPinSetupPrompt,
                priority: PromptPriority.securityPinSetup,
                isGate: false,
                component: PinSecurityPrompt,
                isDue:
                    routeCapabilities.pin &&
                    !getPreference(UserPreferences._securityPinSetupPrompt),
            },
            {
                id: UserPreferences._passkeyUnlockOfferPrompt,
                priority: PromptPriority.passkeyUnlockOffer,
                isGate: false,
                isSheet: true,
                component: PasskeyUnlockOfferPrompt,
                isDue:
                    routeCapabilities.vaultSecuritySettings &&
                    passkeyUnlockOffer.isDue &&
                    !getPreference(UserPreferences._passkeyUnlockOfferPrompt),
            },
            {
                id: UserPreferences._legacyQuantumNoticePrompt,
                priority: PromptPriority.legacyQuantumNotice,
                isGate: false,
                component: LegacyQuantumPrompt,
                isDue:
                    !getPreference(
                        UserPreferences._legacyQuantumNoticePrompt,
                    ) && legacyQuantumPrompt.isDue,
            },
            {
                // No `getPreference` guard, unlike the one-time nudges above:
                // this is due again every time the app disables biometrics, and
                // the recorded reason is what says whether it is.
                id: BIOMETRICS_DISABLED_PROMPT_ID,
                priority: PromptPriority.biometricsDisabled,
                isGate: false,
                // Its PIN step's numpad clears the bottom inset itself.
                isFullBleed: true,
                component: BiometricsDisabledPrompt,
                // Re-enabling asks for the PIN, so an owed one is set first.
                isDue: biometricsDisabledPrompt.isDue && !isLegacyPinOwed,
            },
        ],
        [
            needsTermsAcceptance,
            isPinRequired,
            isLegacyPinOwed,
            isChecking,
            needsMigration,
            analyticsConsent,
            getPreference,
            bannerPrompt.isDue,
            bannerPrompt.isForced,
            earlierKeystorePrompt.isDue,
            legacyQuantumPrompt.isDue,
            biometricsDisabledPrompt.isDue,
            passkeyUnlockOffer.isDue,
        ],
    )

    const prompt = useMemo(() => {
        if (isLockOverlayVisible) {
            return undefined
        }

        // A wipe also empties the accounts, and its success sheet must not wait
        // behind a gate. Read here because clearing its marker re-renders
        // nothing, while the lock overlay leaving does.
        const isBeforeAccountsReady =
            !hasAccounts && !isSheetOpen && readPendingWipe() === null

        return candidates
            .filter(
                candidate =>
                    candidate.isDue &&
                    (hasAccounts ||
                        (candidate.isBeforeAccounts &&
                            isBeforeAccountsReady)) &&
                    (candidate.ignoresDismissal ||
                        !dismissedIds.includes(candidate.id)),
            )
            .sort((a, b) => b.priority - a.priority)[0]
    }, [
        candidates,
        dismissedIds,
        hasAccounts,
        isLockOverlayVisible,
        isSheetOpen,
    ])

    // Identity-stable: `prompt` is rebuilt whenever the registry recomputes, so
    // assigning it straight into state would re-render, rebuild it again and
    // spin. Harmless while every prompt waited behind a timer; a gate sets this
    // synchronously, which turns the churn into a hot loop.
    const showPrompt = useCallback((next: Prompt) => {
        setNextPrompt(current => (current?.id === next.id ? current : next))
    }, [])

    useEffect(() => {
        if (!prompt) {
            setNextPrompt(undefined)
            return
        }

        let cancelled = false
        let timeoutId: Optional<ReturnType<typeof setTimeout>>

        const showPromptAfterChecks = async () => {
            // For the PIN security prompt, check if PIN is already enabled
            if (prompt.id === UserPreferences._securityPinSetupPrompt) {
                const pinEnabled = await checkPinEnabled()
                if (pinEnabled) {
                    // Self-heal: persist the preference so future checks are synchronous
                    setPreference(prompt.id, true)
                    if (!cancelled) {
                        dismiss(prompt.id)
                    }
                    return
                }
            }

            if (cancelled) return

            // The delay is "don't ambush someone the instant they open the
            // app", which is a property of the session, not of each prompt.
            // Paying it per prompt is what made a post-migration launch a
            // sequence of separate ambushes — the second and third
            // now follow the first immediately.
            //
            // A gate skips the delay outright: it holds sheet presentation from
            // the moment it is due, so any wait here is a window where the app
            // looks normal but silently swallows taps. It marks the delay paid
            // too — the user has now been interrupted, so the nudges queued
            // behind it should follow on rather than wait again. Not before the
            // first account: the next nudge would cover the naming screen.
            if (prompt.isGate) {
                if (hasAccounts) markEntryDelayPaid()
                showPrompt(prompt)
                return
            }

            // The overlay paints beneath gorhom's portal, so a nudge shown over an
            // open sheet (a deep-linked Send) sits hidden under it while its hold
            // swallows the sheets that sheet asks for, such as the discard
            // confirmation. It waits for the sheet to close instead. A held sheet
            // counts as open too, so an answered prompt must still leave: its hold
            // would otherwise keep that sheet from ever presenting.
            if (isSheetOpen) {
                setNextPrompt(current =>
                    current?.id === prompt.id ? current : undefined,
                )
                return
            }

            if (hasPaidEntryDelay) {
                showPrompt(prompt)
                return
            }

            timeoutId = setTimeout(() => {
                if (!cancelled) {
                    if (hasAccounts) markEntryDelayPaid()
                    showPrompt(prompt)
                }
            }, LONG_PROMPT_DISPLAY_DELAY)
        }

        void showPromptAfterChecks()

        return () => {
            cancelled = true
            if (timeoutId) {
                clearTimeout(timeoutId)
            }
        }
    }, [
        prompt,
        checkPinEnabled,
        setPreference,
        dismiss,
        hasAccounts,
        hasPaidEntryDelay,
        markEntryDelayPaid,
        showPrompt,
        isSheetOpen,
    ])

    // The prompt overlay is in-tree, so gorhom's portal (and the sheets every
    // signing overlay drives) paints above it — a sign-review sheet could
    // otherwise be actioned while a legally-required gate is up. Holding at
    // the manager keeps new sheets off screen until the prompt is answered.
    // Keyed to `prompt`, not `nextPrompt`: the latter lands a display delay
    // later, and a sheet that paints inside that window is already presented
    // and so survives the hold (e.g. a WC deep-link cold start).
    // A gate holds from the moment it is due; a nudge only while it is on
    // screen. Holding a nudge pre-emptively bought nothing and cost a lot: for
    // the length of the display delay the app looked idle while quietly
    // discarding every sheet the user asked for, which is both a dead tap in
    // the product and three intermittently failing browser e2e specs.
    useEffect(() => {
        setPresentationHeld(!!prompt?.isGate || !!nextPrompt, 'blocking-prompt')
    }, [prompt?.isGate, nextPrompt, setPresentationHeld])
    // Never leave the hold stuck on if the container unmounts.
    useEffect(
        () => () => setPresentationHeld(false, 'blocking-prompt'),
        [setPresentationHeld],
    )

    // Hides only the prompt that was answered: hiding every prompt would
    // silently suppress the rest for the session. The queue advances to the
    // next by priority instead.
    const hidePrompt = (id: string) => {
        dismiss(id)
    }

    const dismissPrompt = (id: string) => {
        setPreference(id, true)
        dismiss(id)
    }

    return {
        hidePrompt,
        dismissPrompt,
        nextPrompt,
    }
}
