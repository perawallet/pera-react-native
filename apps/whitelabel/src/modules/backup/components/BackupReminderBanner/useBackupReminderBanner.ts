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

import { useCallback } from 'react'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useSelectedAccount } from '@perawallet/wallet-core-accounts'
import { useRequiresMnemonicBackup } from '@perawallet/wallet-core-backup'
import type { MainStackParamList } from '@navigation/types'

export type UseBackupReminderBannerResult = {
    isVisible: boolean
    backUp: () => void
}

export const useBackupReminderBanner = (): UseBackupReminderBannerResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<MainStackParamList>>()
    const account = useSelectedAccount()
    const isVisible = useRequiresMnemonicBackup(account)

    const backUp = useCallback(() => {
        navigation.navigate('Backup', { screen: 'ShowPhrase' })
    }, [navigation])

    return { isVisible, backUp }
}
