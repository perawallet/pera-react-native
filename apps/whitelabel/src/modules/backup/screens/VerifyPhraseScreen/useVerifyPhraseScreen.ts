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

import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigation, type ParamListBase } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { addressOn, useSelectedAccount } from '@perawallet/wallet-core-accounts'
import { useMarkMnemonicBackupComplete } from '@perawallet/wallet-core-backup'
import { MNEMONIC_WORDLIST } from '@perawallet/wallet-core-kms'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import type { MainStackParamList } from '@navigation/types'
import {
    useBackupQuiz,
    type BackupQuizQuestion,
} from '../../hooks/useBackupQuiz'
import { useRandomMnemonicForAddress } from '../../hooks/useRandomMnemonicForAddress'

const SCREEN_CAPTURE_TAG = 'backup-verify-phrase'
const VERIFICATION_WORD_COUNT = 3

/** Which stack the quiz runs in, which decides where a pass lands. */
export type VerifyPhraseFlow = 'onboarding' | 'backup'

export type UseVerifyPhraseScreenResult = {
    questions: BackupQuizQuestion[]
    select: (question: number, option: number) => void
    /** Every question has an answer, so the set can be submitted. */
    isComplete: boolean
    submit: () => void
    /** The submitted answers were wrong. */
    hasError: boolean
    retry: () => void
    isLoading: boolean
    /** The words to ask about couldn't be read. */
    hasReadError: boolean
    reload: () => void
}

export const useVerifyPhraseScreen = (
    flow: VerifyPhraseFlow,
): UseVerifyPhraseScreenResult => {
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    // Mounted in the onboarding stack and in the main stack's backup flow,
    // both of which name this route VerifyPhrase.
    const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>()
    const account = useSelectedAccount()
    const scope = useHomeChainScope()
    const address = account ? addressOn(account, scope) : undefined
    const { picks, isLoading, error } = useRandomMnemonicForAddress(
        address,
        account,
        VERIFICATION_WORD_COUNT,
    )
    const markBackupComplete = useMarkMnemonicBackupComplete()
    // A new pool reference is how useBackupQuiz is told to rebuild its
    // questions.
    const [distractorPool, setDistractorPool] = useState(MNEMONIC_WORDLIST)
    // Held here, not read from the quiz: the quiz clears its error on the
    // first tap, and the banner vanishing mid-answer shifts the options
    // under the next tap.
    const [hasError, setHasError] = useState(false)
    // A double press lands twice before the reset unmounts this screen.
    const isDoneRef = useRef(false)

    const onSuccess = useCallback(() => {
        if (isDoneRef.current) return
        isDoneRef.current = true
        if (account) markBackupComplete(account)
        // ShowPhrase sits below this screen; both exits leave nothing a back
        // gesture could reveal the phrase on.
        if (flow === 'onboarding') {
            navigation.reset({ index: 0, routes: [{ name: 'OnboardingDone' }] })
        } else {
            navigation
                .getParent<NativeStackNavigationProp<MainStackParamList>>()
                ?.popTo('Home')
        }
    }, [account, markBackupComplete, navigation, flow])

    const correctPairs = useMemo(() => picks ?? [], [picks])
    const onWrong = useCallback(() => setHasError(true), [])
    const { items, onSelect, onSubmit, isFilled } = useBackupQuiz(
        correctPairs,
        distractorPool,
        onSuccess,
        onWrong,
    )

    const submit = useCallback(() => {
        setHasError(false)
        onSubmit()
    }, [onSubmit])

    const select = useCallback(
        (question: number, option: number) => {
            const word = items[question]?.options[option]
            if (word !== undefined) onSelect(question, word)
        },
        [items, onSelect],
    )

    const retry = useCallback(() => {
        setHasError(false)
        setDistractorPool([...MNEMONIC_WORDLIST])
    }, [])

    // The sampled words are read once per mount, so a fresh mount re-reads.
    const reload = useCallback(() => {
        navigation.replace('VerifyPhrase')
    }, [navigation])

    return {
        questions: items,
        select,
        isComplete: isFilled,
        submit,
        hasError,
        retry,
        isLoading,
        hasReadError: error !== null,
        reload,
    }
}
