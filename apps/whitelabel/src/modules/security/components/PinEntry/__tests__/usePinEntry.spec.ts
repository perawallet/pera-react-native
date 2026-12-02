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

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    allowScreenCaptureAsync,
    preventScreenCaptureAsync,
} from 'expo-screen-capture'
import { SECURE_SCREEN_CAPTURE_TAG } from '@hooks/usePreventScreenCapture'
import { usePinEntry } from '../usePinEntry'

vi.mock('@perawallet/wallet-core-security', () => ({ PIN_LENGTH: 6 }))

const FULL_PIN = '123456'

type Result = { current: ReturnType<typeof usePinEntry> }

const type = (result: Result, digits: string) =>
    act(() => {
        for (const digit of digits) result.current.handleDigit(digit)
    })

describe('usePinEntry', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('completes once the PIN is full, after the last dot has drawn', () => {
        const onPinComplete = vi.fn()
        const { result } = renderHook(() => usePinEntry({ onPinComplete }))

        type(result, FULL_PIN)

        expect(result.current.filledCount).toBe(6)
        expect(onPinComplete).not.toHaveBeenCalled()

        act(() => vi.runAllTimers())

        expect(onPinComplete).toHaveBeenCalledExactlyOnceWith(FULL_PIN)
    })

    it('hands the pad a count and never the digits', () => {
        const { result } = renderHook(() =>
            usePinEntry({ onPinComplete: vi.fn() }),
        )

        type(result, '12')

        expect(result.current).toEqual({
            filledCount: 2,
            handleDigit: expect.any(Function),
            handleDelete: expect.any(Function),
        })
    })

    // Each completion is a verify attempt counted toward lockout, so taps
    // landing before a re-render must not submit the PIN twice.
    it('completes once when more digits land after the last one', () => {
        const onPinComplete = vi.fn()
        const { result } = renderHook(() => usePinEntry({ onPinComplete }))

        type(result, `${FULL_PIN}78`)
        act(() => result.current.handleDelete())
        type(result, '9')
        act(() => vi.runAllTimers())

        expect(onPinComplete).toHaveBeenCalledExactlyOnceWith(FULL_PIN)
    })

    it('blocks screen capture while a PIN is being entered', () => {
        const { unmount } = renderHook(() =>
            usePinEntry({ onPinComplete: vi.fn() }),
        )

        expect(preventScreenCaptureAsync).toHaveBeenCalledWith(
            SECURE_SCREEN_CAPTURE_TAG,
        )
        expect(allowScreenCaptureAsync).not.toHaveBeenCalled()

        unmount()

        expect(allowScreenCaptureAsync).toHaveBeenCalledWith(
            SECURE_SCREEN_CAPTURE_TAG,
        )
    })

    it('does not complete a partial PIN', () => {
        const onPinComplete = vi.fn()
        const { result } = renderHook(() => usePinEntry({ onPinComplete }))

        type(result, '12')
        act(() => vi.runAllTimers())

        expect(onPinComplete).not.toHaveBeenCalled()
    })

    it('removes the last digit on delete', () => {
        const onPinComplete = vi.fn()
        const { result } = renderHook(() => usePinEntry({ onPinComplete }))

        type(result, '129')
        act(() => result.current.handleDelete())
        type(result, '3456')
        act(() => vi.runAllTimers())

        expect(onPinComplete).toHaveBeenCalledExactlyOnceWith(FULL_PIN)
    })

    it('drops the digits when the step changes', () => {
        const onPinComplete = vi.fn()
        const { result, rerender } = renderHook(
            ({ resetKey }: { resetKey: string }) =>
                usePinEntry({ onPinComplete, resetKey }),
            { initialProps: { resetKey: 'enter' } },
        )

        type(result, '99')
        rerender({ resetKey: 'enter' })
        expect(result.current.filledCount).toBe(2)

        rerender({ resetKey: 'confirm' })
        expect(result.current.filledCount).toBe(0)

        type(result, FULL_PIN)
        act(() => vi.runAllTimers())
        expect(onPinComplete).toHaveBeenCalledExactlyOnceWith(FULL_PIN)
    })

    it('starts over when a PIN is rejected, and clears the error on the next digit', () => {
        const onPinComplete = vi.fn()
        const onClearError = vi.fn()
        const { result, rerender } = renderHook(
            ({ hasError }: { hasError: boolean }) =>
                usePinEntry({ onPinComplete, hasError, onClearError }),
            { initialProps: { hasError: false } },
        )

        type(result, '000000')
        act(() => vi.runAllTimers())
        rerender({ hasError: true })
        expect(result.current.filledCount).toBe(0)

        type(result, '1')

        expect(onClearError).toHaveBeenCalledTimes(1)
        expect(result.current.filledCount).toBe(1)

        type(result, '23456')
        act(() => vi.runAllTimers())
        expect(onPinComplete).toHaveBeenLastCalledWith(FULL_PIN)
    })
})
