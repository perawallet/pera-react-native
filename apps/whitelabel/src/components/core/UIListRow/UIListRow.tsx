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

import type { ReactNode } from 'react'
import { TouchableOpacity, View } from 'react-native'
import { UIIcon } from '../UIIcon'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UIListRowProps = {
    title: string
    subtitle?: string
    value?: string
    leading?: ReactNode
    trailing?: ReactNode
    onPress?: () => void
    isDestructive?: boolean
    /** For a pick-one list: set on every row, it checks the chosen one. */
    isSelected?: boolean
    /** For an on/off row: screen readers announce it as a checkbox. */
    isChecked?: boolean
    testID?: string
}

export const UIListRow = ({
    title,
    subtitle,
    value,
    leading,
    trailing,
    onPress,
    isDestructive = false,
    isSelected,
    isChecked,
    testID,
}: UIListRowProps) => {
    const styles = useStyles()
    const content = (
        <>
            {leading}
            <View style={styles.text}>
                <UIText color={isDestructive ? 'negative' : 'textPrimary'}>
                    {title}
                </UIText>
                {subtitle ? (
                    <UIText
                        variant='caption'
                        color='textSecondary'
                    >
                        {subtitle}
                    </UIText>
                ) : null}
            </View>
            {value ? <UIText color='textSecondary'>{value}</UIText> : null}
            {isSelected ? (
                <UIIcon
                    name='check'
                    color='primary'
                />
            ) : null}
            {trailing}
        </>
    )

    if (!onPress) {
        return (
            <View
                style={styles.row}
                testID={testID}
            >
                {content}
            </View>
        )
    }

    return (
        <TouchableOpacity
            style={styles.row}
            onPress={onPress}
            accessibilityRole={isChecked === undefined ? 'button' : 'checkbox'}
            accessibilityState={
                isSelected === undefined && isChecked === undefined
                    ? undefined
                    : { selected: isSelected, checked: isChecked }
            }
            testID={testID}
        >
            {content}
        </TouchableOpacity>
    )
}
