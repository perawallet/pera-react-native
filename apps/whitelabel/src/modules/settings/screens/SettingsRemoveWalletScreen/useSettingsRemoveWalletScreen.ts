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
import { useNavigation, usePreventRemove } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useSelectedAccount } from '@perawallet/wallet-core-accounts'
import { useRequiresMnemonicBackup } from '@perawallet/wallet-core-backup'
import { logger } from '@perawallet/wallet-core-shared'
import { useDeleteAllData } from '@hooks/useDeleteAllData'
import type { MainStackParamList } from '@navigation/types'
import { useOnboardingStore } from '@modules/onboarding'
import { useRequirePinVerification } from '@modules/security'

type UseSettingsRemoveWalletScreenResult = {
    confirm: () => Promise<void>
    isRemoving: boolean
    /** Seen only while the wallet is still here: a wipe that empties the accounts store has already left for Welcome. */
    hasFailed: boolean
    /** The phrase was never backed up, so removing loses the wallet for good. */
    isBackupRequired: boolean
    backUpFirst: () => void
}

// The wipe navigates nowhere: the emptied accounts store is what sends the
// root to Welcome, and this screen unmounts with the rest of the main stack.
export const useSettingsRemoveWalletScreen =
    (): UseSettingsRemoveWalletScreenResult => {
        const navigation =
            useNavigation<NativeStackNavigationProp<MainStackParamList>>()
        const isBackupRequired = useRequiresMnemonicBackup(useSelectedAccount())
        const requirePinVerification = useRequirePinVerification()
        const { deleteAllData } = useDeleteAllData()
        const [isRemoving, setIsRemoving] = useState(false)
        const [hasFailed, setHasFailed] = useState(false)
        // Held across the PIN prompt too, so a second tap can't queue a
        // second prompt and a second wipe behind the first.
        const isBusyRef = useRef(false)

        const confirm = useCallback(async () => {
            if (isBusyRef.current) return
            isBusyRef.current = true
            setHasFailed(false)
            try {
                if (!(await requirePinVerification())) return
                setIsRemoving(true)
                try {
                    await deleteAllData()
                } finally {
                    useOnboardingStore.getState().resetState()
                }
            } catch (error) {
                // A wipe that got going has already emptied the accounts store
                // and left its marker, so the next launch finishes it.
                logger.error('Remove wallet did not complete', { error })
                setHasFailed(true)
            } finally {
                isBusyRef.current = false
                setIsRemoving(false)
            }
        }, [requirePinVerification, deleteAllData])

        // Leaving mid-wipe would strand the user on a half-deleted wallet.
        usePreventRemove(isRemoving, () => {})

        const backUpFirst = useCallback(() => {
            navigation.navigate('Backup', { screen: 'ShowPhrase' })
        }, [navigation])

        return { confirm, isRemoving, hasFailed, isBackupRequired, backUpFirst }
    }
