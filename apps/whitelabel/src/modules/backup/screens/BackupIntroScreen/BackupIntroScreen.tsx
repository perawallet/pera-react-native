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

import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { UIButton, UIEmptyState, UIScreen } from '@components/core'
import type { OnboardingStackParamList } from '@navigation/types'
import { useT } from '../../../../i18n'

export const BackupIntroScreen = () => {
    const t = useT()
    const navigation =
        useNavigation<
            NativeStackNavigationProp<OnboardingStackParamList, 'BackupIntro'>
        >()

    return (
        <UIScreen
            footer={
                <>
                    <UIButton
                        title={t('backup.intro.back_up_now')}
                        onPress={() => navigation.navigate('ShowPhrase')}
                        testID='backup-intro-back-up'
                    />
                    <UIButton
                        variant='secondary'
                        title={t('backup.intro.later')}
                        onPress={() => navigation.navigate('OnboardingDone')}
                        testID='backup-intro-later'
                    />
                </>
            }
        >
            <UIEmptyState
                icon='shield'
                title={t('backup.intro.title')}
                body={t('backup.intro.body')}
            />
        </UIScreen>
    )
}
