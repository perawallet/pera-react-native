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
import type { ReactNode } from 'react'
import { TextInput, View } from 'react-native'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UITextInputProps = {
    label: string
    value: string
    onChangeText: (v: string) => void
    error?: string
    placeholder?: string
    right?: ReactNode
    testID?: string
}

export const UITextInput = ({
    label,
    value,
    onChangeText,
    error,
    placeholder,
    right,
    testID,
}: UITextInputProps) => {
    const { theme } = useTheme()
    const styles = useStyles({ hasError: Boolean(error) })

    return (
        <View style={styles.container}>
            <UIText
                variant='label'
                color='textSecondary'
            >
                {label}
            </UIText>
            <View style={styles.field}>
                <TextInput
                    style={styles.input}
                    value={value}
                    onChangeText={onChangeText}
                    placeholder={placeholder}
                    placeholderTextColor={theme.colors.textMuted}
                    accessibilityLabel={label}
                    testID={testID}
                />
                {right}
            </View>
            {error ? (
                <UIText
                    variant='caption'
                    color='negative'
                >
                    {error}
                </UIText>
            ) : null}
        </View>
    )
}
