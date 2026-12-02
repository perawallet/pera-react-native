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
import {
    UIBanner,
    UIIcon,
    UIListRow,
    UIScreen,
    UISwitch,
} from '@components/core'
import { ChangePasscode } from '@modules/security'
import { useT } from '../../../../i18n'
import { useSettingsSecurityScreen } from './useSettingsSecurityScreen'

export const SettingsSecurityScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const {
        isBiometricsEnabled,
        isTogglingBiometrics,
        biometricsError,
        toggleBiometrics,
        isChangingPasscode,
        hasChangedPasscode,
        startChangePasscode,
        finishChangePasscode,
        cancelChangePasscode,
    } = useSettingsSecurityScreen()

    if (isChangingPasscode) {
        return (
            <UIScreen>
                <ChangePasscode
                    onChanged={finishChangePasscode}
                    onCancel={cancelChangePasscode}
                />
            </UIScreen>
        )
    }

    return (
        <UIScreen
            title={t('settings.security.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
            isScrollable
        >
            {hasChangedPasscode ? (
                <UIBanner
                    tone='info'
                    title={t('settings.security.passcode_changed')}
                />
            ) : null}
            <UIListRow
                title={t('settings.security.change_passcode')}
                trailing={
                    <UIIcon
                        name='chevron-right'
                        color='textMuted'
                    />
                }
                onPress={startChangePasscode}
                testID='settings-security-change-passcode'
            />
            <UIListRow
                title={t('settings.security.biometrics')}
                trailing={
                    <UISwitch
                        isChecked={isBiometricsEnabled}
                        onToggle={() => void toggleBiometrics()}
                        isDisabled={isTogglingBiometrics}
                        accessibilityLabel={t('settings.security.biometrics')}
                        testID='settings-security-biometrics'
                    />
                }
            />
            {biometricsError ? (
                <UIBanner
                    tone='warning'
                    title={t(biometricsError)}
                />
            ) : null}
        </UIScreen>
    )
}
