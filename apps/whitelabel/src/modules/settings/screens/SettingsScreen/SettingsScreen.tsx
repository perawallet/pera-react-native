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
import { UIIcon, UIListRow, UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { useSettingsScreen } from './useSettingsScreen'

export const SettingsScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const { rows, openRow } = useSettingsScreen()

    return (
        <UIScreen
            title={t('settings.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
            isScrollable
        >
            {rows.map(row => (
                <UIListRow
                    key={row.key}
                    title={row.title}
                    value={row.value}
                    isDestructive={row.isDestructive}
                    trailing={
                        <UIIcon
                            name='chevron-right'
                            color='textMuted'
                        />
                    }
                    onPress={() => openRow(row.route)}
                    testID={`settings-row-${row.key}`}
                />
            ))}
        </UIScreen>
    )
}
