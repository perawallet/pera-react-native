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

import { useMemo } from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useToast } from '../useToast'
import { Notifier, type NotifierRoot } from 'react-native-notifier'

vi.mock('react-native-notifier', () => ({
    Notifier: {
        showNotification: vi.fn(),
    },
}))

const { toastStyles } = vi.hoisted(() => ({
    toastStyles: {
        notifierContainer: { zIndex: 10_000 },
        baseStyle: { zIndex: 1000 },
        successStyle: { backgroundColor: 'green' },
        successStyleText: { color: 'white' },
        errorStyle: { backgroundColor: 'red' },
        errorStyleText: { color: 'white' },
        infoStyle: { backgroundColor: 'blue' },
        infoStyleText: { color: 'white' },
        warningStyle: { backgroundColor: 'yellow' },
        warningStyleText: { color: 'black' },
    },
}))

// Rebuilds the styles whenever the props identity changes, as the real makeStyles does.
vi.mock('@rneui/themed', () => ({
    makeStyles: () => (props: unknown) =>
        useMemo(() => ({ ...toastStyles, props }), [props]),
}))

vi.mock('@constants/ui', () => ({
    SHORT_PROMPT_DISPLAY_DELAY: 300,
    LONG_PROMPT_DISPLAY_DELAY: 600,
}))

describe('useToast', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('keeps the same showToast across renders', () => {
        const { result, rerender } = renderHook(() => useToast())
        const { showToast } = result.current

        rerender()

        expect(result.current.showToast).toBe(showToast)
    })

    it('should show success toast', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.showToast({
                title: 'Success',
                body: 'Operation completed',
                type: 'success',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Success',
                description: 'Operation completed',
                componentProps: expect.objectContaining({
                    titleStyle: { color: 'white' },
                }),
            }),
        )
    })

    it('should show error toast', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.showToast({
                title: 'Error',
                body: 'Operation failed',
                type: 'error',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Error',
                description: 'Operation failed',
                containerProps: expect.objectContaining({
                    testID: 'toast_error',
                }),
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'red' },
                    ]),
                }),
            }),
        )
    })

    it('should show warning toast', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.showToast({
                title: 'Warning',
                body: 'Be careful',
                type: 'warning',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Warning',
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'yellow' },
                    ]),
                }),
            }),
        )
    })

    it('should show info toast by default', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.showToast({
                title: 'Info',
                body: 'Just so you know',
                type: 'info',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Info',
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'blue' },
                    ]),
                }),
            }),
        )
    })

    it('infoToast shows info-styled notification', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.infoToast('Info Title', 'Info body text')
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Info Title',
                description: 'Info body text',
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'blue' },
                    ]),
                    titleStyle: { color: 'white' },
                }),
            }),
        )
    })

    it('errorToast shows error-styled notification', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.errorToast('Error Title', 'Error body text')
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Error Title',
                description: 'Error body text',
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'red' },
                    ]),
                    titleStyle: { color: 'white' },
                }),
            }),
        )
    })

    it('shows a title given in the options instead of the message title', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.errorToast('Connection failed', 'B', {
                title: 'Removed 3 of 5 assets',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Removed 3 of 5 assets',
                description: 'B',
            }),
        )
    })

    it('errorToast forwards options to showToast', () => {
        const notifier = {
            showNotification: vi.fn(),
            hideNotification: vi.fn(),
        }
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.errorToast('T', 'B', {
                notifier: notifier as unknown as NotifierRoot,
                delayLength: 'short',
            })
            vi.advanceTimersByTime(299)
        })
        expect(notifier.showNotification).not.toHaveBeenCalled()

        act(() => {
            vi.advanceTimersByTime(1)
        })

        expect(notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'T', description: 'B' }),
        )
        expect(Notifier.showNotification).not.toHaveBeenCalled()
    })

    it('successToast shows success-styled notification', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.successToast('Success Title', 'Success body text')
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'Success Title',
                description: 'Success body text',
                componentProps: expect.objectContaining({
                    containerStyle: expect.arrayContaining([
                        { backgroundColor: 'green' },
                    ]),
                    titleStyle: { color: 'white' },
                }),
            }),
        )
    })

    it('passes top-level containerStyle with toast zIndex token', () => {
        const { result } = renderHook(() => useToast())

        act(() => {
            result.current.showToast({
                title: 'Test',
                body: 'Test body',
                type: 'info',
            })
            vi.runAllTimers()
        })

        expect(Notifier.showNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                containerStyle: { zIndex: 10_000 },
            }),
        )
    })
})
