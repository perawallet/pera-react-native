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

import type { SvgProps } from 'react-native-svg'
import { useTheme } from '@rneui/themed'
import { useMemo } from 'react'
import { ICON_LIBRARY, type IconName } from './constants'
import { PWTouchableOpacity } from '../PWTouchableOpacity'
import { getIconPixelSize, type PWIconSize, type PWIconVariant } from './types'

/** The smallest comfortable touch target, in points. */
const MIN_TOUCH_TARGET = 44

export type PWIconBaseProps = {
    name: IconName
    size?: PWIconSize
    variant?: PWIconVariant
    dismissKeyboardOnPress?: boolean
} & Omit<
    SvgProps,
    'color' | 'width' | 'height' | 'onPress' | 'accessibilityLabel'
>

export type PWIconProps = PWIconBaseProps &
    (
        | {
              onPress?: undefined
              accessibilityLabel?: string
              allowRapidPress?: undefined
          }
        // A pressable icon has no text to read out, so it must be named.
        | {
              onPress: NonNullable<SvgProps['onPress']>
              accessibilityLabel: string
              /** Lets every press of a quick series through; see PWTouchableOpacity. */
              allowRapidPress?: boolean
          }
    )

export const PWIcon = ({
    name,
    size = 'md',
    variant = 'primary',
    onPress,
    disabled,
    dismissKeyboardOnPress = true,
    allowRapidPress,
    accessibilityLabel,
    testID,
    hitSlop,
    ...rest
}: PWIconProps) => {
    const { theme } = useTheme()
    const IconComponent = ICON_LIBRARY[name]

    const variantColors: Record<PWIconVariant, string> = useMemo(
        () => ({
            primary: theme.colors.textMain,
            buttonPrimary: theme.colors.buttonPrimaryText,
            secondary: theme.colors.textGray,
            tertiary: theme.colors.textGrayLighter,
            helper: theme.colors.buttonSquareIcon,
            white: theme.colors.textWhite,
            link: theme.colors.linkPrimary,
            error: theme.colors.alertNegative,
            positive: theme.colors.positive,
            negative: theme.colors.negative,
            warning: theme.colors.warningText,
            brand: theme.colors.primary,
            favorite: theme.colors.favorite,
            banner: theme.colors.bannerText,
        }),
        [theme],
    )

    const disabledColors: Record<PWIconVariant, string> = useMemo(
        () => ({
            primary: theme.colors.textGray,
            buttonPrimary: theme.colors.textGray,
            secondary: theme.colors.textGray,
            tertiary: theme.colors.textGray,
            helper: theme.colors.textGray,
            white: theme.colors.textGray,
            link: theme.colors.textGray,
            error: theme.colors.alertNegative,
            positive: theme.colors.textGray,
            negative: theme.colors.textGray,
            warning: theme.colors.textGray,
            brand: theme.colors.textGray,
            favorite: theme.colors.textGray,
            banner: theme.colors.textGray,
        }),
        [theme],
    )

    if (!IconComponent) return null

    const resolvedSize = getIconPixelSize(theme, size)
    const resolvedColor = disabled
        ? disabledColors[variant]
        : variantColors[variant]

    // web react-native-svg only sets width/height as SVG attributes, and a
    // bare <svg> defaults to flex-shrink: 1 — mirror the size into style so
    // icons stay rigid in tight flex rows. Native ignores this (Yoga already
    // treats width/height as fixed). Consumer style stays last so it wins.
    const { style, ...restProps } = rest
    const rigidSizeStyle = {
        width: resolvedSize,
        height: resolvedSize,
        flexShrink: 0,
    }

    // Every icon is a react-native-svg subtree of real Android Views, and
    // TalkBack's node walk is quadratic over such a subtree with a node-info
    // allocation per visit (ReactAccessibilityDelegate.getTalkbackDescription ->
    // isSpeakingNode -> hasNonActionableSpeakingDescendants). That walk was the
    // app's top ANR. A decorative icon offers a screen reader nothing — the
    // name belongs on the control wrapping it — so keep it out of the tree:
    // 'no-hide-descendants' is the exact flag isSpeakingNode bails on.
    const isDecorative = !!onPress || accessibilityLabel === undefined
    const decorativeAccessibilityProps = isDecorative
        ? ({
              accessibilityElementsHidden: true,
              importantForAccessibility: 'no-hide-descendants',
          } as const)
        : { accessibilityLabel }

    const icon = (
        <IconComponent
            width={resolvedSize}
            height={resolvedSize}
            color={resolvedColor}
            // `disabled` is never forwarded: any non-null value makes
            // react-native-svg a touch responder, which takes the tap from a
            // pressable wrapping the icon.
            {...decorativeAccessibilityProps}
            {...(onPress ? undefined : { testID, hitSlop })}
            {...restProps}
            style={onPress ? rigidSizeStyle : [rigidSizeStyle, style]}
        />
    )

    if (!onPress) return icon

    // An svg is not a control to a screen reader, so the press goes on a
    // touchable around it, with everything that places it on the screen.
    return (
        <PWTouchableOpacity
            onPress={onPress}
            disabled={disabled}
            dismissKeyboardOnPress={dismissKeyboardOnPress}
            allowRapidPress={allowRapidPress}
            hitSlop={
                hitSlop ?? Math.max(0, (MIN_TOUCH_TARGET - resolvedSize) / 2)
            }
            style={style}
            testID={testID}
            accessibilityRole='button'
            accessibilityLabel={accessibilityLabel}
        >
            {icon}
        </PWTouchableOpacity>
    )
}
