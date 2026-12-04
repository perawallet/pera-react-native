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
import type { Decimal } from 'decimal.js'
import { useEffect, useState } from 'react'
import { TextInput, View } from 'react-native'
import type { Optional } from '@perawallet/wallet-core-shared'
import { UIText } from '../UIText'
import { parseAmountInput } from './parseAmountInput'
import { useStyles } from './styles'

export type UIAmountInputProps = {
    value: Optional<Decimal>
    onChange: (v: Optional<Decimal>) => void
    decimals: number
    symbol: string
    label: string
    error?: string
    testID?: string
}

export const UIAmountInput = ({
    value,
    onChange,
    decimals,
    symbol,
    label,
    error,
    testID,
}: UIAmountInputProps) => {
    const { theme } = useTheme()
    const styles = useStyles()
    const [text, setText] = useState(value?.toFixed() ?? '')

    // Adopt an outside change, but leave a partial entry like "1." alone: it
    // parses to the same value the parent already holds.
    useEffect(() => {
        const current = parseAmountInput(text, decimals)?.value
        if (
            value === undefined
                ? current !== undefined
                : !value.equals(current ?? NaN)
        ) {
            setText(value?.toFixed() ?? '')
        }
        // text is read only to compare; re-running on every keystroke would fight the user
        // oxlint-disable-next-line react/exhaustive-deps
    }, [value, decimals])

    const handleChangeText = (raw: string) => {
        const parsed = parseAmountInput(raw, decimals)
        if (!parsed) return
        setText(parsed.text)
        onChange(parsed.value)
    }

    return (
        <View style={styles.container}>
            <View style={styles.row}>
                <TextInput
                    style={styles.input}
                    value={text}
                    onChangeText={handleChangeText}
                    placeholder='0'
                    placeholderTextColor={theme.colors.textMuted}
                    keyboardType='decimal-pad'
                    accessibilityLabel={label}
                    testID={testID}
                />
                <UIText
                    variant='heading'
                    color='textSecondary'
                >
                    {symbol}
                </UIText>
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
