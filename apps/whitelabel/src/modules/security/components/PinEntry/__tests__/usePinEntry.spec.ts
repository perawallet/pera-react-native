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

        act(() => result.current.handleChange(FULL_PIN))

        expect(result.current.pin).toBe(FULL_PIN)
        expect(onPinComplete).not.toHaveBeenCalled()

        act(() => vi.runAllTimers())

        expect(onPinComplete).toHaveBeenCalledExactlyOnceWith(FULL_PIN)
    })

    // Each completion is a verify attempt counted toward lockout, so two taps
    // landing before a re-render must not submit the same PIN twice.
    it('completes once when two full-length changes land in one tick', () => {
        const onPinComplete = vi.fn()
        const { result } = renderHook(() => usePinEntry({ onPinComplete }))

        act(() => {
            result.current.handleChange(FULL_PIN)
            result.current.handleChange(FULL_PIN)
        })
        act(() => vi.runAllTimers())

        expect(onPinComplete).toHaveBeenCalledTimes(1)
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

        act(() => result.current.handleChange('12'))
        act(() => vi.runAllTimers())

        expect(onPinComplete).not.toHaveBeenCalled()
    })

    it('drops the digits when the step changes', () => {
        const { result, rerender } = renderHook(
            ({ resetKey }: { resetKey: string }) =>
                usePinEntry({ onPinComplete: vi.fn(), resetKey }),
            { initialProps: { resetKey: 'enter' } },
        )

        act(() => result.current.handleChange('12'))
        rerender({ resetKey: 'enter' })
        expect(result.current.pin).toBe('12')

        rerender({ resetKey: 'confirm' })
        expect(result.current.pin).toBe('')
    })

    it('starts over when a PIN is rejected, and clears the error on the next digit', () => {
        const onClearError = vi.fn()
        const { result, rerender } = renderHook(
            ({ hasError }: { hasError: boolean }) =>
                usePinEntry({ onPinComplete: vi.fn(), hasError, onClearError }),
            { initialProps: { hasError: false } },
        )

        act(() => result.current.handleChange(FULL_PIN))
        rerender({ hasError: true })
        expect(result.current.pin).toBe('')

        act(() => result.current.handleChange('1'))

        expect(onClearError).toHaveBeenCalledTimes(1)
        expect(result.current.pin).toBe('1')
    })
})
