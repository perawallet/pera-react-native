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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { addressOn, useSelectedAccount } from '@perawallet/wallet-core-accounts'
import { useMarkMnemonicBackupComplete } from '@perawallet/wallet-core-backup'
import { MNEMONIC_WORDLIST } from '@perawallet/wallet-core-kms'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import type { OnboardingStackParamList } from '@navigation/types'
import {
    useBackupQuiz,
    type BackupQuizQuestion,
} from '../../hooks/useBackupQuiz'
import { useRandomMnemonicForAddress } from '../../hooks/useRandomMnemonicForAddress'

const SCREEN_CAPTURE_TAG = 'backup-verify-phrase'
const VERIFICATION_WORD_COUNT = 3

export type UseVerifyPhraseScreenResult = {
    questions: BackupQuizQuestion[]
    select: (question: number, option: number) => void
    isComplete: boolean
    hasError: boolean
    isLoading: boolean
    retry: () => void
}

export const useVerifyPhraseScreen = (): UseVerifyPhraseScreenResult => {
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    const navigation =
        useNavigation<
            NativeStackNavigationProp<OnboardingStackParamList, 'VerifyPhrase'>
        >()
    const account = useSelectedAccount()
    const scope = useHomeChainScope()
    const address = account ? addressOn(account, scope) : undefined
    const { picks, isLoading } = useRandomMnemonicForAddress(
        address,
        account,
        VERIFICATION_WORD_COUNT,
    )
    const markBackupComplete = useMarkMnemonicBackupComplete()
    // A new pool reference is how useBackupQuiz is told to rebuild its
    // questions and clear the error.
    const [distractorPool, setDistractorPool] = useState(MNEMONIC_WORDLIST)
    const isDoneRef = useRef(false)

    const onSuccess = useCallback(() => {
        if (isDoneRef.current) return
        isDoneRef.current = true
        if (account) markBackupComplete(account)
        navigation.replace('OnboardingDone')
    }, [account, markBackupComplete, navigation])

    const correctPairs = useMemo(() => picks ?? [], [picks])
    const { items, onSelect, onSubmit, isFilled, hasError } = useBackupQuiz(
        correctPairs,
        distractorPool,
        onSuccess,
    )

    // The last answer submits; a wrong set rebuilds the questions, which
    // empties the selections and stops this from firing again.
    useEffect(() => {
        if (isFilled) onSubmit()
    }, [isFilled, onSubmit])

    const select = useCallback(
        (question: number, option: number) => {
            const word = items[question]?.options[option]
            if (word !== undefined) onSelect(question, word)
        },
        [items, onSelect],
    )

    const retry = useCallback(() => {
        setDistractorPool([...MNEMONIC_WORDLIST])
    }, [])

    return {
        questions: items,
        select,
        isComplete: isFilled,
        hasError,
        isLoading,
        retry,
    }
}
