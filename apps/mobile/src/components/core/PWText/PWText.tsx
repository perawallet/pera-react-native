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

import { useContext } from 'react'
import { Text as RNEText } from '@rneui/themed'
import { useStyles } from './styles'
import {
    type StyleProp,
    type TextStyle,
    type TextProps,
    StyleSheet,
    useWindowDimensions,
} from 'react-native'
import type { FontWeight, TypographyVariant } from '@theme/typography'
import {
    DEFAULT_MINIMUM_FONT_SCALE,
    MAX_FONT_SIZE_MULTIPLIER,
} from '../constants'
import { scaleLineHeight } from '@theme/scaling'
import { getTestProps } from '@utils/test-id-helper'
import { useOverflowProbe } from './useOverflowProbe'
import { PWTextToneContext } from './PWTextToneContext'
import { hasSoftHyphen } from './hasSoftHyphen'

export type PWTextProps = {
    children?: React.ReactNode
    style?: StyleProp<TextStyle>
    variant?: TypographyVariant
    weight?: FontWeight
    numberOfLines?: number
    ellipsizeMode?: TextProps['ellipsizeMode']
    truncate?: boolean
    adjustsFontSizeToFit?: TextProps['adjustsFontSizeToFit']
    minimumFontScale?: TextProps['minimumFontScale']
    selectable?: TextProps['selectable']
    /** false keeps the text at its style's size whatever the OS font size, for letters that are part of a fixed-size graphic. */
    allowFontScaling?: TextProps['allowFontScaling']
    accessibilityLabel?: TextProps['accessibilityLabel']
    /** `link` on a pressable nested in a sentence makes it its own screen-reader stop. */
    accessibilityRole?: TextProps['accessibilityRole']
    testID?: string
    onPress?: () => void
}

export const PWText = ({
    children,
    style,
    variant = 'body',
    weight,
    numberOfLines,
    ellipsizeMode,
    truncate,
    adjustsFontSizeToFit,
    minimumFontScale,
    selectable,
    allowFontScaling,
    onPress,
    testID,
    ...props
}: PWTextProps) => {
    const styles = useStyles({ variant, weight })
    const tone = useContext(PWTextToneContext)
    const { fontScale = 1 } = useWindowDimensions()

    const baseStyle = [
        styles.text,
        tone === 'secondary' && styles.secondary,
        truncate && styles.truncate,
        style,
    ]
    const { lineHeight, fontSize } = StyleSheet.flatten<TextStyle>(baseStyle)
    // With scaling off, native text no longer multiplies lineHeight by the OS scale, so pre-dividing by it would shrink the line box below the glyphs.
    const scaledLineHeight = scaleLineHeight(
        lineHeight,
        fontSize,
        allowFontScaling === false ? 1 : fontScale,
        MAX_FONT_SIZE_MULTIPLIER,
    )

    const resolvedMinimumFontScale =
        minimumFontScale ??
        (adjustsFontSizeToFit ? DEFAULT_MINIMUM_FONT_SCALE : undefined)
    const resolvedNumberOfLines = numberOfLines ?? (truncate ? 1 : undefined)

    const overflowProbe = useOverflowProbe({
        children,
        testID,
        numberOfLines: resolvedNumberOfLines,
    })

    return (
        <RNEText
            style={[
                baseStyle,
                scaledLineHeight !== undefined && {
                    lineHeight: scaledLineHeight,
                },
            ]}
            numberOfLines={resolvedNumberOfLines}
            ellipsizeMode={ellipsizeMode ?? (truncate ? 'tail' : undefined)}
            adjustsFontSizeToFit={adjustsFontSizeToFit}
            minimumFontScale={resolvedMinimumFontScale}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
            allowFontScaling={allowFontScaling}
            selectable={selectable}
            // Android skips soft hyphens unless this is on. It also hyphenates by dictionary, so it stays off for other text: a name or note must not gain a hyphen.
            android_hyphenationFrequency={
                resolvedNumberOfLines !== 1 && hasSoftHyphen(children)
                    ? 'normal'
                    : undefined
            }
            onPress={onPress}
            onLayout={overflowProbe.onLayout}
            onTextLayout={overflowProbe.onTextLayout}
            {...getTestProps(testID)}
            {...props}
        >
            {children}
        </RNEText>
    )
}
