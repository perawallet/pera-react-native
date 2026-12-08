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
import {
    type RouteProp,
    useNavigation,
    useRoute,
} from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import type { PWInputRef } from '@components/core'
import { useErrorToast } from '@hooks/useErrorToast'
import { useIsMounted } from '@hooks/useIsMounted'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useMnemonicWordEntry } from '@modules/onboarding'
import { usePinGatedScreen } from '@modules/security'
import { useMnemonicForAddress, usePassphraseAccount } from '../../hooks'
import type { BackupStackParamList } from '../../routes/types'

// Every Universal Wallet Pera creates or imports has a 24-word passphrase.
const UNIVERSAL_WALLET_WORD_COUNT = 24

export type UseBackupRestorePassphraseScreenResult = {
    words: string[]
    focused: number
    suggestions: string[]
    refCallbacks: ((ref: Nullable<PWInputRef>) => void)[]
    isPinGateResolved: boolean
    canRestore: boolean
    isRestoring: boolean
    handleWordChange: (value: string, index: number) => void
    handleFocus: (index: number) => void
    handleSubmitEditing: (index: number) => void
    handleSelectSuggestion: (word: string) => void
    handleRestore: () => Promise<void>
}

export const useBackupRestorePassphraseScreen =
    (): UseBackupRestorePassphraseScreenResult => {
        const navigation =
            useNavigation<
                NativeStackNavigationProp<
                    BackupStackParamList,
                    'BackupRestorePassphrase'
                >
            >()
        const { params } =
            useRoute<
                RouteProp<BackupStackParamList, 'BackupRestorePassphrase'>
            >()
        const { t } = useLanguage()
        const { errorToast, successToast } = useToast()
        const { showError } = useErrorToast()
        const isMounted = useIsMounted()
        const isPinGateResolved = usePinGatedScreen()
        const account = usePassphraseAccount(params.address, params.accountId)
        const { restoreEntropy } = useMnemonicForAddress(
            params.address,
            account,
        )
        const [isRestoring, setIsRestoring] = useState(false)
        // State lags a second tap that lands before the re-render.
        const isRestoringRef = useRef(false)

        const onTooManyWords = useCallback(() => {
            errorToast(
                t('restore_passphrase.screen.too_many_words_title'),
                t('restore_passphrase.screen.too_many_words_body'),
            )
        }, [errorToast, t])

        const onInsufficientSlots = useCallback(() => {
            errorToast(
                t('restore_passphrase.screen.insufficient_slots_title'),
                t('restore_passphrase.screen.insufficient_slots_body'),
            )
        }, [errorToast, t])

        const {
            words,
            focused,
            suggestions,
            setFocused,
            handleWordChange,
            handleSelectSuggestion,
            refCallbacks,
            handleSubmitEditing,
            areAllWordsValid,
            getMnemonicIndices,
        } = useMnemonicWordEntry({
            wordCount: UNIVERSAL_WALLET_WORD_COUNT,
            onTooManyWords,
            onInsufficientSlots,
        })

        const canRestore = isPinGateResolved && areAllWordsValid

        const handleRestore = useCallback(async () => {
            if (!canRestore || isRestoringRef.current) return
            const indices = getMnemonicIndices()
            if (!indices) return

            isRestoringRef.current = true
            setIsRestoring(true)
            try {
                await restoreEntropy(indices)
                successToast(
                    t('restore_passphrase.screen.success_title'),
                    t('restore_passphrase.screen.success_body'),
                )
                if (isMounted()) navigation.getParent()?.goBack()
            } catch (error) {
                logger.error('RestorePassphrase: restore failed', {
                    error: toError(error).message,
                })
                showError(error, t('restore_passphrase.screen.error_title'))
            } finally {
                zeroBytes(indices)
                isRestoringRef.current = false
                if (isMounted()) setIsRestoring(false)
            }
        }, [
            canRestore,
            getMnemonicIndices,
            restoreEntropy,
            successToast,
            showError,
            t,
            isMounted,
            navigation,
        ])

        return {
            words,
            focused,
            suggestions,
            refCallbacks,
            isPinGateResolved,
            canRestore,
            isRestoring,
            handleWordChange: (value: string, index: number) =>
                void handleWordChange(value, index),
            handleFocus: setFocused,
            handleSubmitEditing,
            handleSelectSuggestion,
            handleRestore,
        }
    }
