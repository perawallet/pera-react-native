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

import { useState } from 'react'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccessibilityActionEvent, LayoutChangeEvent } from 'react-native'
import { usePWSlideToConfirm } from '../usePWSlideToConfirm'

const pan = vi.hoisted(() => ({
    update: (_event: { translationX: number }) => {},
    end: () => {},
}))

vi.mock('react-native-reanimated', async () => {
    const { useRef } = await import('react')
    return {
        useSharedValue: (initial: number) => useRef({ value: initial }).current,
        useAnimatedStyle: (style: () => object) => ({ read: style }),
        interpolateColor: () => '',
        Easing: { bezier: () => undefined },
        withTiming: (
            toValue: number,
            _config: object,
            onFinished?: (finished: boolean) => void,
        ) => {
            onFinished?.(true)
            return toValue
        },
    }
})

vi.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: () => void) => queueMicrotask(fn),
}))

vi.mock('react-native-gesture-handler', () => ({
    Gesture: {
        Pan: () => {
            const builder = {
                enabled: () => builder,
                onUpdate: (update: typeof pan.update) => {
                    pan.update = update
                    return builder
                },
                onEnd: (end: typeof pan.end) => {
                    pan.end = end
                    return builder
                },
            }
            return builder
        },
    },
}))

const TRACK_WIDTH = 300
const THUMB_SIZE = 48
const TRACK_INSET = 4
const TRACK_END = TRACK_WIDTH - THUMB_SIZE - TRACK_INSET * 2

const slide = (translationX: number) =>
    act(async () => {
        pan.update({ translationX })
        pan.end()
    })

const activateEvent = (actionName: string) =>
    ({ nativeEvent: { actionName } }) as AccessibilityActionEvent

const renderIdleSlider = (
    flags: Partial<
        Record<'isLoading' | 'isDisabled' | 'isConfirmed', boolean>
    > = {},
) => {
    const onConfirm = vi.fn()
    const { result } = renderHook(() =>
        usePWSlideToConfirm({
            onConfirm,
            thumbSize: THUMB_SIZE,
            trackInset: TRACK_INSET,
            isLoading: false,
            isDisabled: false,
            isConfirmed: false,
            ...flags,
        }),
    )
    return { onConfirm, accessibilityProps: result.current.accessibilityProps }
}

const renderSlider = (startsLoading = false) => {
    const onConfirm = vi.fn()
    const { result } = renderHook(() => {
        const [isLoading, setIsLoading] = useState(false)
        const slider = usePWSlideToConfirm({
            onConfirm: () => {
                onConfirm()
                if (startsLoading) setIsLoading(true)
            },
            thumbSize: THUMB_SIZE,
            trackInset: TRACK_INSET,
            isLoading,
            isDisabled: false,
            isConfirmed: false,
        })
        return { ...slider, setIsLoading }
    })
    act(() =>
        result.current.onTrackLayout({
            nativeEvent: { layout: { width: TRACK_WIDTH } },
        } as LayoutChangeEvent),
    )
    const thumbX = () => {
        const { read } = result.current.thumbAnimatedStyle as unknown as {
            read: () => { transform: [{ translateX: number }] }
        }
        return read().transform[0].translateX
    }
    return { onConfirm, result, thumbX }
}

describe('usePWSlideToConfirm', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('returns the thumb to the start once a confirm did not begin loading', async () => {
        const { onConfirm, thumbX } = renderSlider()

        await slide(TRACK_END)

        expect(onConfirm).toHaveBeenCalledTimes(1)
        expect(thumbX()).toBe(0)
    })

    it('needs another full slide to confirm again', async () => {
        const { onConfirm } = renderSlider()
        await slide(TRACK_END)

        await slide(10)
        expect(onConfirm).toHaveBeenCalledTimes(1)

        await slide(TRACK_END)
        expect(onConfirm).toHaveBeenCalledTimes(2)
    })

    it('needs a full slide even from a thumb still on its way back', async () => {
        const { onConfirm } = renderSlider()

        await act(async () => {
            pan.update({ translationX: TRACK_END })
            pan.update({ translationX: 10 })
            pan.end()
        })

        expect(onConfirm).not.toHaveBeenCalled()
    })

    it('keeps the thumb at the end while loading and returns it after', async () => {
        const { result, thumbX } = renderSlider(true)

        await slide(TRACK_END)
        expect(thumbX()).toBe(TRACK_END)

        act(() => result.current.setIsLoading(false))
        expect(thumbX()).toBe(0)
    })

    it('confirms on a screen reader activation, on iOS and on Android', () => {
        const { onConfirm, accessibilityProps } = renderIdleSlider()

        accessibilityProps.onAccessibilityTap?.()
        expect(onConfirm).toHaveBeenCalledTimes(1)

        accessibilityProps.onAccessibilityAction?.(activateEvent('activate'))
        accessibilityProps.onAccessibilityAction?.(activateEvent('longpress'))
        expect(onConfirm).toHaveBeenCalledTimes(2)
    })

    it.each(['isLoading', 'isDisabled', 'isConfirmed'] as const)(
        'ignores a screen reader activation while %s',
        flag => {
            const { onConfirm, accessibilityProps } = renderIdleSlider({
                [flag]: true,
            })

            accessibilityProps.onAccessibilityTap?.()
            accessibilityProps.onAccessibilityAction?.(
                activateEvent('activate'),
            )

            expect(onConfirm).not.toHaveBeenCalled()
            expect(accessibilityProps['aria-disabled']).toBe(true)
        },
    )
})
