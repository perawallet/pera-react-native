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

import { useCallback, useEffect, useState } from 'react'
import type {
    AccessibilityActionEvent,
    LayoutChangeEvent,
    ViewProps,
    ViewStyle,
} from 'react-native'
import { useTheme } from '@rneui/themed'
import { Gesture } from 'react-native-gesture-handler'
import {
    interpolateColor,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
    type AnimatedStyle,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { SLIDE_TO_CONFIRM_ANIMATION_DURATION } from '@constants/ui'

const COMPLETE_THRESHOLD_RATIO = 0.9
const ACTIVATE_ACTIONS = [{ name: 'activate' }]

type UsePWSlideToConfirmParams = {
    onConfirm: () => void
    thumbSize: number
    trackInset: number
    isLoading: boolean
    isDisabled: boolean
    isConfirmed: boolean
}

type UsePWSlideToConfirmResult = {
    panGesture: ReturnType<typeof Gesture.Pan>
    thumbAnimatedStyle: AnimatedStyle<ViewStyle>
    fillAnimatedStyle: AnimatedStyle<ViewStyle>
    labelOverlayClipStyle: AnimatedStyle<ViewStyle>
    labelOverlayInnerStyle: AnimatedStyle<ViewStyle>
    rootAnimatedStyle: AnimatedStyle<ViewStyle>
    idleContentStyle: AnimatedStyle<ViewStyle>
    loadingContentStyle: AnimatedStyle<ViewStyle>
    confirmedContentStyle: AnimatedStyle<ViewStyle>
    onTrackLayout: (event: LayoutChangeEvent) => void
    accessibilityProps: Pick<
        ViewProps,
        | 'accessible'
        | 'accessibilityRole'
        | 'aria-disabled'
        | 'aria-busy'
        | 'accessibilityActions'
        | 'onAccessibilityAction'
        | 'onAccessibilityTap'
    >
}

const getPhaseTarget = (isLoading: boolean, isConfirmed: boolean): number => {
    if (isConfirmed) return 2
    if (isLoading) return 1
    return 0
}

export const usePWSlideToConfirm = ({
    onConfirm,
    thumbSize,
    trackInset,
    isLoading,
    isDisabled,
    isConfirmed,
}: UsePWSlideToConfirmParams): UsePWSlideToConfirmResult => {
    const { theme } = useTheme()
    const translateX = useSharedValue(0)
    const trackWidth = useSharedValue(0)
    const phase = useSharedValue(getPhaseTarget(isLoading, isConfirmed))

    useEffect(() => {
        phase.value = withTiming(getPhaseTarget(isLoading, isConfirmed), {
            duration: SLIDE_TO_CONFIRM_ANIMATION_DURATION,
        })
    }, [isLoading, isConfirmed, phase])

    // A confirm that starts no loading (it failed, was refused or opened another
    // screen) changes neither flag, so counting confirms is what returns the thumb.
    const [confirmCount, setConfirmCount] = useState(0)
    const handleConfirm = useCallback(() => {
        setConfirmCount(count => count + 1)
        onConfirm()
    }, [onConfirm])

    useEffect(() => {
        if (!isLoading && !isConfirmed) {
            translateX.value = withTiming(0, {
                duration: SLIDE_TO_CONFIRM_ANIMATION_DURATION,
            })
        }
    }, [isLoading, isConfirmed, confirmCount, translateX])

    const onTrackLayout = useCallback(
        (event: LayoutChangeEvent) => {
            trackWidth.value = event.nativeEvent.layout.width
        },
        [trackWidth],
    )

    const isActive = !isLoading && !isDisabled && !isConfirmed

    const handleActivate = useCallback(() => {
        if (isActive) onConfirm()
    }, [isActive, onConfirm])

    const handleAccessibilityAction = useCallback(
        (event: AccessibilityActionEvent) => {
            if (event.nativeEvent.actionName === 'activate') handleActivate()
        },
        [handleActivate],
    )

    const panGesture = Gesture.Pan()
        .enabled(isActive)
        .onUpdate(event => {
            const maxOffset = Math.max(
                0,
                trackWidth.value - thumbSize - trackInset * 2,
            )
            // Measured from the start, never from a thumb still on its way back,
            // so every confirm takes a full slide.
            translateX.value = Math.min(
                Math.max(0, event.translationX),
                maxOffset,
            )
        })
        .onEnd(() => {
            const maxOffset = Math.max(
                0,
                trackWidth.value - thumbSize - trackInset * 2,
            )
            const threshold = maxOffset * COMPLETE_THRESHOLD_RATIO

            if (translateX.value >= threshold && maxOffset > 0) {
                translateX.value = withTiming(
                    maxOffset,
                    { duration: SLIDE_TO_CONFIRM_ANIMATION_DURATION },
                    finished => {
                        if (finished) {
                            scheduleOnRN(handleConfirm)
                        }
                    },
                )
            } else {
                translateX.value = withTiming(0, {
                    duration: SLIDE_TO_CONFIRM_ANIMATION_DURATION,
                })
            }
        })

    const thumbAnimatedStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: translateX.value }],
    }))

    const fillAnimatedStyle = useAnimatedStyle(() => ({
        width: translateX.value + thumbSize,
    }))

    const labelOverlayClipStyle = useAnimatedStyle(() => ({
        width: translateX.value + thumbSize + trackInset,
    }))

    const labelOverlayInnerStyle = useAnimatedStyle(() => ({
        width: trackWidth.value,
    }))

    const idleColor = theme.colors.layerGrayLighter
    const loadingColor = theme.colors.buttonHelperPeraIcon
    const confirmedColor = theme.colors.positive

    const rootAnimatedStyle = useAnimatedStyle(() => ({
        backgroundColor: interpolateColor(
            phase.value,
            [0, 1, 2],
            [idleColor, loadingColor, confirmedColor],
        ),
    }))

    const idleContentStyle = useAnimatedStyle(() => ({
        opacity: 1 - Math.min(Math.max(phase.value, 0), 1),
    }))

    const loadingContentStyle = useAnimatedStyle(() => ({
        opacity:
            phase.value <= 1
                ? Math.max(0, phase.value)
                : Math.max(0, 2 - phase.value),
    }))

    const confirmedContentStyle = useAnimatedStyle(() => ({
        opacity: Math.max(0, phase.value - 1),
    }))

    return {
        panGesture,
        thumbAnimatedStyle,
        fillAnimatedStyle,
        labelOverlayClipStyle,
        labelOverlayInnerStyle,
        rootAnimatedStyle,
        idleContentStyle,
        loadingContentStyle,
        confirmedContentStyle,
        onTrackLayout,
        accessibilityProps: {
            accessible: true,
            accessibilityRole: 'button',
            'aria-disabled': !isActive,
            'aria-busy': isLoading,
            // A screen reader can't slide, and only its activation gesture fires
            // these: iOS sends onAccessibilityTap, Android `activate`.
            onAccessibilityTap: handleActivate,
            accessibilityActions: ACTIVATE_ACTIONS,
            onAccessibilityAction: handleAccessibilityAction,
        },
    }
}
