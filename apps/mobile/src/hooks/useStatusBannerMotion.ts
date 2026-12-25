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

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ViewStyle } from 'react-native'
import {
    type AnimatedStyle,
    Easing,
    interpolate,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated'
import {
    OFFLINE_BANNER_COLLAPSE_MS,
    OFFLINE_BANNER_COLLAPSE_TRANSLATE,
    OFFLINE_BANNER_ENTER_MS,
    OFFLINE_BANNER_ENTER_TRANSLATE,
} from '@constants/ui'
import type { Nullable } from '@perawallet/wallet-core-shared'

export type UseStatusBannerMotionResult = {
    isExpanded: boolean
    /** Stays true through the collapse animation, so the fade-out is visible. */
    isExplanationRendered: boolean
    /** Shows the explanation, then collapses it after `durationMs`. */
    expandFor: (durationMs: number) => void
    collapse: () => void
    entryAnimatedStyle: AnimatedStyle<ViewStyle>
    explanationAnimatedStyle: AnimatedStyle<ViewStyle>
}

/** The entry and explanation motion of the status pills that share the top slot. */
export const useStatusBannerMotion = (
    isVisible: boolean,
): UseStatusBannerMotionResult => {
    const [isExpanded, setIsExpanded] = useState(false)
    const [isExplanationRendered, setIsExplanationRendered] = useState(false)
    const collapseTimerRef =
        useRef<Nullable<ReturnType<typeof setTimeout>>>(null)
    const entryProgress = useSharedValue(0)
    const expandProgress = useSharedValue(0)

    const collapse = useCallback(() => {
        if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
        collapseTimerRef.current = null
        setIsExpanded(false)
    }, [])

    const expandFor = useCallback(
        (durationMs: number) => {
            if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
            setIsExpanded(true)
            collapseTimerRef.current = setTimeout(collapse, durationMs)
        },
        [collapse],
    )

    useEffect(() => {
        if (!isVisible) {
            // Reset so the next appearance replays the entry animation.
            entryProgress.value = 0
            return
        }
        entryProgress.value = withTiming(1, {
            duration: OFFLINE_BANNER_ENTER_MS,
            easing: Easing.out(Easing.cubic),
        })
    }, [isVisible, entryProgress])

    useEffect(() => {
        if (isExpanded) {
            setIsExplanationRendered(true)
            expandProgress.value = withTiming(1, {
                duration: OFFLINE_BANNER_COLLAPSE_MS,
            })
            return
        }

        expandProgress.value = withTiming(0, {
            duration: OFFLINE_BANNER_COLLAPSE_MS,
        })
        const unmountTimer = setTimeout(
            () => setIsExplanationRendered(false),
            OFFLINE_BANNER_COLLAPSE_MS,
        )
        return () => clearTimeout(unmountTimer)
    }, [isExpanded, expandProgress])

    useEffect(
        () => () => {
            if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current)
        },
        [],
    )

    const entryAnimatedStyle = useAnimatedStyle(() => ({
        opacity: entryProgress.value,
        transform: [
            {
                translateY: interpolate(
                    entryProgress.value,
                    [0, 1],
                    [-OFFLINE_BANNER_ENTER_TRANSLATE, 0],
                ),
            },
        ],
    }))

    const explanationAnimatedStyle = useAnimatedStyle(() => ({
        opacity: expandProgress.value,
        transform: [
            {
                translateY: interpolate(
                    expandProgress.value,
                    [0, 1],
                    [-OFFLINE_BANNER_COLLAPSE_TRANSLATE, 0],
                ),
            },
        ],
    }))

    return {
        isExpanded,
        isExplanationRendered,
        expandFor,
        collapse,
        entryAnimatedStyle,
        explanationAnimatedStyle,
    }
}
