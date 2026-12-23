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

import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useCompactBanner } from '../useCompactBanner'

const mocks = vi.hoisted(() => ({
    isVisible: true,
    withSequence: vi.fn(() => 1),
    cancelAnimation: vi.fn(),
}))

vi.mock('@hooks/useIsAnimationVisible', () => ({
    useIsAnimationVisible: () => mocks.isVisible,
}))

// The shared stub hands out a new shared value on every render, which would
// restart the effect under test.
vi.mock('react-native-reanimated', () => ({
    Easing: { inOut: () => undefined, quad: () => undefined },
    useSharedValue: (value: number) => useRef({ value }).current,
    useAnimatedStyle: () => ({}),
    withTiming: (value: number) => value,
    withSequence: mocks.withSequence,
    cancelAnimation: mocks.cancelAnimation,
}))

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))

describe('useCompactBanner', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        mocks.isVisible = true
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('runs no animation between pulses', () => {
        renderHook(() => useCompactBanner())

        advance(10_999)
        expect(mocks.withSequence).not.toHaveBeenCalled()

        advance(1)
        expect(mocks.withSequence).toHaveBeenCalledTimes(1)

        advance(11_000)
        expect(mocks.withSequence).toHaveBeenCalledTimes(2)
    })

    it('stops while Home is covered and resumes when it shows again', () => {
        const { rerender } = renderHook(() => useCompactBanner())
        advance(11_000)

        mocks.isVisible = false
        rerender()
        expect(mocks.cancelAnimation).toHaveBeenCalledTimes(1)
        advance(60_000)
        expect(mocks.withSequence).toHaveBeenCalledTimes(1)

        mocks.isVisible = true
        rerender()
        advance(11_000)
        expect(mocks.withSequence).toHaveBeenCalledTimes(2)
    })
})
