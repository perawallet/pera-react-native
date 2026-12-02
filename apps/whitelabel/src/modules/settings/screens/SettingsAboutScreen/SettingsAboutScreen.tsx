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
import { UIIcon, UIListRow, UIScreen, UIText } from '@components/core'
import { BrandLogo } from '../../../../brand'
import { useT } from '../../../../i18n'
import { useSettingsAboutScreen } from './useSettingsAboutScreen'

export const SettingsAboutScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const { appName, version, build, links } = useSettingsAboutScreen()

    return (
        <UIScreen
            title={t('settings.about.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
            isScrollable
        >
            <BrandLogo size='lg' />
            <UIText variant='heading'>{appName}</UIText>
            <UIText
                color='textSecondary'
                testID='settings-about-version'
            >
                {t('settings.about.version', { version, build })}
            </UIText>
            {links.map(link => (
                <UIListRow
                    key={link.key}
                    title={t(link.label)}
                    trailing={
                        <UIIcon
                            name='external-link'
                            color='textMuted'
                        />
                    }
                    onPress={link.open}
                    testID={`settings-about-${link.key}`}
                />
            ))}
        </UIScreen>
    )
}
