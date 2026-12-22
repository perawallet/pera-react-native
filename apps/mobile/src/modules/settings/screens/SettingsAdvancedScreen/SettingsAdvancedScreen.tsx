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

import {
    PWIcon,
    PWListItem,
    PWScreen,
    PWSwitch,
    PWText,
    PWView,
} from '@components/core'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useLanguage } from '@hooks/useLanguage'
import { routeCapabilities } from '@routes/capabilities'
import { useStyles } from './styles'
import { useSettingsAdvancedScreen } from './useSettingsAdvancedScreen'

export const SettingsAdvancedScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const navigation = useAppNavigation()
    const {
        isAnalyticsEnabled,
        handleAnalyticsToggle,
        isHapticFeedbackEnabled,
        handleHapticFeedbackToggle,
    } = useSettingsAdvancedScreen()

    return (
        <PWScreen testID='settings_advanced_screen'>
            <PWView style={styles.container}>
                <PWListItem
                    icon='house'
                    title={t('settings.advanced.launch_label')}
                    onPress={() => navigation.push('LaunchSettings')}
                    style={styles.row}
                    testID='settings_advanced_launch_item'
                />
                {routeCapabilities.confirmationModeSetting && (
                    <PWListItem
                        icon='check'
                        title={t('settings.advanced.confirmation_label')}
                        onPress={() => navigation.push('ConfirmationSettings')}
                        style={styles.row}
                        testID='settings_advanced_confirmation_item'
                    />
                )}
                {routeCapabilities.hapticFeedback && (
                    <PWView style={styles.toggleRow}>
                        <PWIcon name='phone' />
                        <PWText
                            style={styles.toggleLabel}
                            truncate
                        >
                            {t('settings.advanced.haptics_label')}
                        </PWText>
                        <PWSwitch
                            value={isHapticFeedbackEnabled}
                            onValueChange={handleHapticFeedbackToggle}
                            testID='settings_advanced_haptics_toggle'
                            accessibilityLabel={t(
                                'settings.advanced.haptics_label',
                            )}
                        />
                    </PWView>
                )}
                <PWView style={styles.toggleRow}>
                    <PWIcon name='chart' />
                    <PWText
                        style={styles.toggleLabel}
                        truncate
                    >
                        {t('analytics_consent.settings_label')}
                    </PWText>
                    <PWSwitch
                        value={isAnalyticsEnabled}
                        onValueChange={handleAnalyticsToggle}
                        testID='settings_advanced_analytics_toggle'
                        accessibilityLabel={t(
                            'analytics_consent.settings_label',
                        )}
                    />
                </PWView>
            </PWView>
        </PWScreen>
    )
}
