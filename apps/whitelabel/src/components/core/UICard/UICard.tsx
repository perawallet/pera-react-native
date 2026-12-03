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
import {
    TouchableOpacity,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native'
import { useStyles } from './styles'

export type UICardTone = 'surface' | 'primary'

export type UICardProps = {
    children: ReactNode
    tone?: UICardTone
    onPress?: () => void
    /** Required with `onPress`: a card's content rarely reads well as a button name. */
    accessibilityLabel?: string
    /** Layout only (width, flex, margins); colour and shape come from `tone`. */
    style?: StyleProp<ViewStyle>
    testID?: string
}

export const UICard = ({
    children,
    tone = 'surface',
    onPress,
    accessibilityLabel,
    style,
    testID,
}: UICardProps) => {
    const styles = useStyles()
    const cardStyle = [styles.card, styles[tone], style]

    if (!onPress) {
        return (
            <View
                style={cardStyle}
                testID={testID}
            >
                {children}
            </View>
        )
    }

    return (
        <TouchableOpacity
            style={cardStyle}
            onPress={onPress}
            accessibilityRole='button'
            accessibilityLabel={accessibilityLabel}
            testID={testID}
        >
            {children}
        </TouchableOpacity>
    )
}
