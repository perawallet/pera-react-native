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
import type { OnboardingStackParamList } from '@navigation/types'

type UseBackupIntroScreenResult = {
    backUpNow: () => void
    later: () => void
}

export const useBackupIntroScreen = (): UseBackupIntroScreenResult => {
    const navigation =
        useNavigation<
            NativeStackNavigationProp<OnboardingStackParamList, 'BackupIntro'>
        >()

    const backUpNow = useCallback(() => {
        navigation.navigate('ShowPhrase')
    }, [navigation])

    // Reset, not pushed: Done is the end of the flow, so nothing behind it
    // should be reachable by going back.
    const later = useCallback(() => {
        navigation.reset({ index: 0, routes: [{ name: 'OnboardingDone' }] })
    }, [navigation])

    return { backUpNow, later }
}
