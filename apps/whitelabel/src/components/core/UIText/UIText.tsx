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
import { Text } from 'react-native'
import type { ColorRole } from '../../../brand/types'
import type { TextVariant } from '../../../theme/typography'
import { useStyles } from './styles'

export type UITextProps = {
    variant?: TextVariant
    color?: ColorRole
    align?: 'left' | 'center' | 'right'
    numberOfLines?: number
    // Nested inside another UIText, this makes an inline link.
    onPress?: () => void
    // Optional so <Trans> can fill a link element with its translated text.
    children?: ReactNode
    testID?: string
}

export const UIText = ({
    variant = 'body',
    color = 'textPrimary',
    align = 'left',
    numberOfLines,
    onPress,
    children,
    testID,
}: UITextProps) => {
    const styles = useStyles({ variant, color, align })
    return (
        <Text
            style={styles.text}
            numberOfLines={numberOfLines}
            onPress={onPress}
            accessibilityRole={onPress ? 'link' : undefined}
            testID={testID}
        >
            {children}
        </Text>
    )
}
