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

import { TouchableOpacity, View } from 'react-native'
import { UIIcon } from '../UIIcon'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UIPinPadProps = {
    length: number
    value: string
    onChange: (v: string) => void
    isDisabled?: boolean
    onBiometricPress?: () => void
}

const DIGIT_ROWS = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
]

export const UIPinPad = ({
    length,
    value,
    onChange,
    isDisabled = false,
    onBiometricPress,
}: UIPinPadProps) => {
    const styles = useStyles()

    const handleDigit = (digit: string) => {
        if (isDisabled || value.length >= length) return
        onChange(value + digit)
    }
    const handleDelete = () => {
        if (isDisabled) return
        onChange(value.slice(0, -1))
    }

    return (
        <View style={styles.container}>
            <View style={styles.dots}>
                {Array.from({ length }, (_, index) => (
                    <View
                        key={index}
                        style={
                            index < value.length ? styles.dotFilled : styles.dot
                        }
                    />
                ))}
            </View>
            {DIGIT_ROWS.map(row => (
                <View
                    key={row.join('')}
                    style={styles.row}
                >
                    {row.map(digit => (
                        <TouchableOpacity
                            key={digit}
                            style={styles.key}
                            onPress={() => handleDigit(digit)}
                            disabled={isDisabled}
                            accessibilityRole='button'
                            testID={`pin-key-${digit}`}
                        >
                            <UIText variant='title'>{digit}</UIText>
                        </TouchableOpacity>
                    ))}
                </View>
            ))}
            <View style={styles.row}>
                <TouchableOpacity
                    style={styles.key}
                    onPress={onBiometricPress}
                    disabled={isDisabled || !onBiometricPress}
                    accessibilityRole='button'
                    testID='pin-key-biometric'
                >
                    {onBiometricPress ? <UIIcon name='fingerprint' /> : null}
                </TouchableOpacity>
                <TouchableOpacity
                    style={styles.key}
                    onPress={() => handleDigit('0')}
                    disabled={isDisabled}
                    accessibilityRole='button'
                    testID='pin-key-0'
                >
                    <UIText variant='title'>0</UIText>
                </TouchableOpacity>
                <TouchableOpacity
                    style={styles.key}
                    onPress={handleDelete}
                    disabled={isDisabled}
                    accessibilityRole='button'
                    testID='pin-key-delete'
                >
                    <UIIcon name='delete' />
                </TouchableOpacity>
            </View>
        </View>
    )
}
