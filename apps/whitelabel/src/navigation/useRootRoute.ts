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

import { useCallback, useEffect, useState } from 'react'
import { useHasAccounts } from '@perawallet/wallet-core-accounts'
import { usePinCode } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useOnboardingStore } from '@modules/onboarding'
import type { OnboardingStackParamList } from './types'

export type RootRoute =
    | { route: 'checking' }
    | { route: 'checkFailed'; retry: () => void }
    | { route: 'main' }
    | {
          route: 'onboarding'
          onboardingInitial: keyof OnboardingStackParamList
      }

export const useRootRoute = (): RootRoute => {
    const hasAccount = useHasAccounts()
    const isOnboarding = useOnboardingStore(state => state.isOnboarding)
    const { checkPinEnabled } = usePinCode()
    const [isPinEnabled, setIsPinEnabled] = useState<Nullable<boolean>>(null)
    const [hasCheckFailed, setHasCheckFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)

    // Re-read when the account or the flow changes: the PIN is set inside the
    // flow, and a wipe clears it. The last answer stands meanwhile, so a
    // re-check never unmounts the navigator on screen.
    useEffect(() => {
        let isCancelled = false
        checkPinEnabled()
            .then(enabled => {
                if (isCancelled) return
                setIsPinEnabled(enabled)
                setHasCheckFailed(false)
            })
            .catch(error => {
                logger.error('Failed to read whether a PIN is set', { error })
                if (!isCancelled) setHasCheckFailed(true)
            })
        return () => {
            isCancelled = true
        }
    }, [checkPinEnabled, hasAccount, isOnboarding, attempt])

    const retry = useCallback(() => {
        setHasCheckFailed(false)
        setAttempt(count => count + 1)
    }, [])

    const onboardingInitial = hasAccount ? 'SetPasscode' : 'Welcome'
    if (isOnboarding) return { route: 'onboarding', onboardingInitial }
    // Fails closed: an unknown PIN state never opens SetPasscode, where a new
    // PIN could be set over the existing one.
    if (hasCheckFailed) return { route: 'checkFailed', retry }
    if (isPinEnabled === null) return { route: 'checking' }
    if (!hasAccount || !isPinEnabled) {
        return { route: 'onboarding', onboardingInitial }
    }
    return { route: 'main' }
}
