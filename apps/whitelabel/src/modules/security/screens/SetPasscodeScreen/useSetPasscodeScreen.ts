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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { usePinCode } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useOnboardingStore } from '@modules/onboarding'
import type { OnboardingStackParamList } from '@navigation/types'
import { usePinEntry } from '../../components/PinEntry'

export type SetPasscodeStep = 'enter' | 'confirm'
export type SetPasscodeError = 'mismatch' | 'save-failed'

type UseSetPasscodeScreenResult = {
    step: SetPasscodeStep
    filledCount: number
    onDigit: (digit: string) => void
    onDelete: () => void
    error: Nullable<SetPasscodeError>
    isSaving: boolean
}

export const useSetPasscodeScreen = (): UseSetPasscodeScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<OnboardingStackParamList>>()
    const { savePin } = usePinCode()
    const [step, setStep] = useState<SetPasscodeStep>('enter')
    const [error, setError] = useState<Nullable<SetPasscodeError>>(null)
    const [isSaving, setIsSaving] = useState(false)
    // A ref, not state: the first entry never needs to render.
    const firstPinRef = useRef('')

    // A relaunch with an account and no PIN opens here with the flow not
    // running, and the root only re-checks the PIN when the flow finishes.
    useEffect(() => {
        const onboarding = useOnboardingStore.getState()
        if (!onboarding.isOnboarding) onboarding.start()
    }, [])

    const startOver = useCallback((reason: SetPasscodeError) => {
        firstPinRef.current = ''
        setStep('enter')
        setError(reason)
    }, [])

    const handlePinComplete = useCallback(
        async (pin: string) => {
            if (step === 'enter') {
                firstPinRef.current = pin
                setStep('confirm')
                return
            }
            if (pin !== firstPinRef.current) {
                startOver('mismatch')
                return
            }
            setIsSaving(true)
            try {
                await savePin(pin)
            } catch (saveError) {
                logger.error('Failed to save the passcode', {
                    error: saveError,
                })
                setIsSaving(false)
                startOver('save-failed')
                return
            }
            firstPinRef.current = ''
            // Replaced, not pushed: going back must not set a second PIN over this one.
            navigation.replace('EnableBiometrics')
        },
        [step, savePin, navigation, startOver],
    )

    const { filledCount, handleDigit, handleDelete } = usePinEntry({
        onPinComplete: pin => void handlePinComplete(pin),
        resetKey: step,
        hasError: error !== null,
        onClearError: () => setError(null),
    })

    return {
        step,
        filledCount,
        onDigit: handleDigit,
        onDelete: handleDelete,
        error,
        isSaving,
    }
}
