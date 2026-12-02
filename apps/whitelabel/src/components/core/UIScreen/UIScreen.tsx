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
import { ScrollView, TouchableOpacity, View } from 'react-native'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { UIIcon } from '../UIIcon'
import { UIText } from '../UIText'
import { BACK_HIT_SLOP } from './constants'
import { useStyles } from './styles'

type BackProps =
    | { onBack?: undefined; backLabel?: undefined }
    | { onBack: () => void; backLabel: string }

export type UIScreenProps = {
    title?: string
    /** Shown where the back button goes; ignored when `onBack` is set. */
    headerLeft?: ReactNode
    headerRight?: ReactNode
    isScrollable?: boolean
    /** False for a list that pads its own content, so it scrolls edge to edge. */
    hasContentPadding?: boolean
    footer?: ReactNode
    children: ReactNode
} & BackProps

export const UIScreen = ({
    title,
    onBack,
    backLabel,
    headerLeft,
    headerRight,
    isScrollable = false,
    hasContentPadding = true,
    footer,
    children,
}: UIScreenProps) => {
    const insets = useSafeAreaInsets()
    const styles = useStyles({ top: insets.top, bottom: insets.bottom })
    const hasHeader = Boolean(title || onBack || headerLeft || headerRight)

    return (
        <View style={styles.screen}>
            {hasHeader ? (
                <View style={styles.header}>
                    <View style={styles.headerSide}>
                        {onBack ? (
                            <TouchableOpacity
                                onPress={onBack}
                                accessibilityRole='button'
                                accessibilityLabel={backLabel}
                                hitSlop={BACK_HIT_SLOP}
                                testID='ui-screen-back'
                            >
                                <UIIcon name='arrow-left' />
                            </TouchableOpacity>
                        ) : (
                            headerLeft
                        )}
                    </View>
                    <View style={styles.title}>
                        <UIText
                            variant='bodyStrong'
                            align='center'
                            numberOfLines={1}
                        >
                            {title ?? ''}
                        </UIText>
                    </View>
                    <View style={[styles.headerSide, styles.headerRight]}>
                        {headerRight}
                    </View>
                </View>
            ) : null}
            {isScrollable ? (
                <ScrollView
                    style={styles.body}
                    // A tap outside an input drops the keyboard; one on a button acts.
                    keyboardShouldPersistTaps='handled'
                    contentContainerStyle={styles.content}
                >
                    {children}
                </ScrollView>
            ) : (
                <View
                    style={[styles.body, hasContentPadding && styles.content]}
                >
                    {children}
                </View>
            )}
            {footer ? (
                // Rides above the keyboard. Its padding already clears the home
                // indicator, which the keyboard covers, so that much comes back off.
                <KeyboardStickyView offset={{ opened: insets.bottom }}>
                    <View style={styles.footer}>{footer}</View>
                </KeyboardStickyView>
            ) : null}
        </View>
    )
}
