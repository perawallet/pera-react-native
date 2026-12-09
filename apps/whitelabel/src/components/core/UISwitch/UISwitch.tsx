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

import { useTheme } from '@rneui/themed'
import { Switch } from 'react-native'

export type UISwitchProps = {
    isChecked: boolean
    onToggle: () => void
    accessibilityLabel: string
    isDisabled?: boolean
    testID?: string
}

export const UISwitch = ({
    isChecked,
    onToggle,
    accessibilityLabel,
    isDisabled = false,
    testID,
}: UISwitchProps) => {
    const { theme } = useTheme()

    return (
        <Switch
            value={isChecked}
            onValueChange={onToggle}
            disabled={isDisabled}
            trackColor={{
                false: theme.colors.border,
                true: theme.colors.primary,
            }}
            thumbColor={theme.colors.surface}
            ios_backgroundColor={theme.colors.border}
            accessibilityRole='switch'
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ checked: isChecked, disabled: isDisabled }}
            testID={testID}
        />
    )
}
