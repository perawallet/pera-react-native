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

type BiometricProps =
    | { onBiometricPress?: undefined; biometricLabel?: undefined }
    | { onBiometricPress: () => void; biometricLabel: string }

export type UIPinPadProps = {
    length: number
    // A count, not the digits: the PIN stays with the caller.
    filledCount: number
    onDigit: (digit: string) => void
    onDelete: () => void
    deleteLabel: string
    progressLabel: (filled: number, length: number) => string
    isDisabled?: boolean
} & BiometricProps

const DIGIT_ROWS = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
]

export const UIPinPad = ({
    length,
    filledCount,
    onDigit,
    onDelete,
    deleteLabel,
    progressLabel,
    isDisabled = false,
    onBiometricPress,
    biometricLabel,
}: UIPinPadProps) => {
    const styles = useStyles()

    const handleDigit = (digit: string) => {
        if (isDisabled || filledCount >= length) return
        onDigit(digit)
    }
    const handleDelete = () => {
        if (isDisabled) return
        onDelete()
    }

    return (
        <View style={styles.container}>
            <View
                style={styles.dots}
                accessible
                aria-label={progressLabel(filledCount, length)}
            >
                {Array.from({ length }, (_, index) => (
                    <View
                        key={index}
                        style={
                            index < filledCount ? styles.dotFilled : styles.dot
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
                {onBiometricPress ? (
                    <TouchableOpacity
                        style={styles.key}
                        onPress={onBiometricPress}
                        disabled={isDisabled}
                        accessibilityRole='button'
                        accessibilityLabel={biometricLabel}
                        testID='pin-key-biometric'
                    >
                        <UIIcon name='fingerprint' />
                    </TouchableOpacity>
                ) : (
                    <View style={styles.key} />
                )}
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
                    accessibilityLabel={deleteLabel}
                    testID='pin-key-delete'
                >
                    <UIIcon name='delete' />
                </TouchableOpacity>
            </View>
        </View>
    )
}
