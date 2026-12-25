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
import { Switch as RNESwitch } from '@rneui/themed'
import { useHaptics } from '@hooks/useHaptics'
import { getTestProps } from '@utils/test-id-helper'

import type { StyleProp, ViewStyle } from 'react-native'

export type PWSwitchProps = {
    value: boolean
    /** Names the setting: the row's text is not part of the switch. */
    accessibilityLabel: string
    onValueChange: (value: boolean) => void
    disabled?: boolean
    style?: StyleProp<ViewStyle>
    color?: string
    testID?: string
}

export const PWSwitch = ({
    value,
    onValueChange,
    disabled,
    style,
    color,
    testID,
    ...props
}: PWSwitchProps) => {
    const haptics = useHaptics()
    const handleValueChange = useCallback(
        (next: boolean) => {
            haptics.selection()
            onValueChange(next)
        },
        [haptics, onValueChange],
    )

    return (
        <RNESwitch
            value={value}
            onValueChange={handleValueChange}
            disabled={disabled}
            style={style}
            color={color}
            {...getTestProps(testID)}
            {...props}
        />
    )
}
