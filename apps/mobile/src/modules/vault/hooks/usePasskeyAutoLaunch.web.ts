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

import { useEffect, useRef, useState } from 'react'
import {
    isPasskeyUnlockEnabled,
    isPasskeyUnlockSupported,
} from '@perawallet/wallet-extension-vault-chrome'

type UsePasskeyAutoLaunchParams = {
    isLockoutChecked: boolean
    lockoutSeconds: number
    isSubmitting: boolean
    isPasskeyPending: boolean
    /** Must handle its own errors; nothing awaits the automatic call. */
    launch: () => Promise<void>
}

type UsePasskeyAutoLaunchResult = {
    canUsePasskey: boolean
}

/**
 * Starts the passkey challenge as soon as one is known to be available, instead
 * of making the user tap "Use Passkey" first. The password stays usable while
 * the prompt is open.
 */
export const usePasskeyAutoLaunch = ({
    isLockoutChecked,
    lockoutSeconds,
    isSubmitting,
    isPasskeyPending,
    launch,
}: UsePasskeyAutoLaunchParams): UsePasskeyAutoLaunchResult => {
    const [canUsePasskey, setCanUsePasskey] = useState(false)
    const [isPasskeySupportChecked, setIsPasskeySupportChecked] =
        useState(false)
    // Burned on the first DECISION below, not on a launch, so a user who arrives
    // locked out gets no unprompted dialog when the countdown reaches zero.
    const hasDecidedRef = useRef(false)
    // A manual tap can land before both probes resolve; if the user already
    // tried and cancelled, a second prompt must not follow.
    const hasAttemptedPasskeyRef = useRef(false)

    useEffect(() => {
        let cancelled = false
        const check = async (): Promise<void> => {
            const [supported, enabled] = await Promise.all([
                isPasskeyUnlockSupported(),
                isPasskeyUnlockEnabled(),
            ])
            if (!cancelled) {
                setCanUsePasskey(supported && enabled)
                setIsPasskeySupportChecked(true)
            }
        }
        void check()
        return () => {
            cancelled = true
        }
    }, [])

    useEffect(() => {
        if (isPasskeyPending) hasAttemptedPasskeyRef.current = true
    }, [isPasskeyPending])

    useEffect(() => {
        if (hasDecidedRef.current) return
        if (!isLockoutChecked || !isPasskeySupportChecked) return
        hasDecidedRef.current = true
        if (hasAttemptedPasskeyRef.current) return
        if (!canUsePasskey || lockoutSeconds > 0 || isSubmitting) return
        void launch()
    }, [
        isLockoutChecked,
        isPasskeySupportChecked,
        canUsePasskey,
        lockoutSeconds,
        isSubmitting,
        launch,
    ])

    return { canUsePasskey }
}
