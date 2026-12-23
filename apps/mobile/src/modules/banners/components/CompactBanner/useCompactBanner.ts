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

import { useEffect } from 'react'
import {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withSequence,
    withTiming,
    type AnimatedStyle,
} from 'react-native-reanimated'
import type { ViewStyle } from 'react-native'
import { useIsAnimationVisible } from '@hooks/useIsAnimationVisible'

const PULSE_MIN_OPACITY = 0.6
const PULSE_RAMP_MS = 1000 // each direction
const PULSE_INTERVAL_MS = 11_000

type UseCompactBannerResult = {
    /** Dims the text briefly every 11 s, to draw the eye back to the strip. */
    pulseStyle: AnimatedStyle<ViewStyle>
}

export const useCompactBanner = (): UseCompactBannerResult => {
    const opacity = useSharedValue(1)
    const isVisible = useIsAnimationVisible()

    useEffect(() => {
        if (!isVisible) return
        // A timer, not withRepeat and withDelay: a pending delay runs a worklet
        // on every frame of the idle time.
        const timer = setInterval(() => {
            opacity.value = withSequence(
                withTiming(PULSE_MIN_OPACITY, {
                    duration: PULSE_RAMP_MS,
                    easing: Easing.inOut(Easing.quad),
                }),
                withTiming(1, { duration: PULSE_RAMP_MS }),
            )
        }, PULSE_INTERVAL_MS)
        return () => {
            clearInterval(timer)
            cancelAnimation(opacity)
            opacity.value = 1
        }
    }, [isVisible, opacity])

    const pulseStyle = useAnimatedStyle(() => ({ opacity: opacity.value }))

    return { pulseStyle }
}
