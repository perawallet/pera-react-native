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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { AppState } from 'react-native'
import { STALL_LIMIT_MS, useHasStalled } from '../useHasStalled'

describe('useHasStalled', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
        AppState.currentState = 'active'
    })

    const changeAppState = (state: 'active' | 'inactive' | 'background') =>
        act(() => {
            const [, listener] = vi.mocked(AppState.addEventListener).mock
                .lastCall!
            listener(state)
        })

    const advance = (ms: number) =>
        act(() => {
            vi.advanceTimersByTime(ms)
        })

    const render = (isPending: boolean) =>
        renderHook(({ pending }) => useHasStalled(pending), {
            initialProps: { pending: isPending },
        })

    it('reports a stall only once the work has been pending for the limit', () => {
        const { result } = render(true)

        advance(STALL_LIMIT_MS - 1)
        expect(result.current).toBe(false)

        advance(1)
        expect(result.current).toBe(true)
    })

    it('clears the stall when the work settles late', () => {
        const { result, rerender } = render(true)
        advance(STALL_LIMIT_MS)

        rerender({ pending: false })

        expect(result.current).toBe(false)
    })

    it('gives work that starts again the full limit', () => {
        const { result, rerender } = render(true)
        advance(STALL_LIMIT_MS)
        rerender({ pending: false })

        rerender({ pending: true })
        expect(result.current).toBe(false)
        advance(STALL_LIMIT_MS - 1)
        expect(result.current).toBe(false)
        advance(1)

        expect(result.current).toBe(true)
    })

    it('never stalls while nothing is pending', () => {
        const { result } = render(false)

        advance(STALL_LIMIT_MS * 2)

        expect(result.current).toBe(false)
    })
    it('does not count time in the background, and starts over on return', () => {
        const { result } = render(true)
        advance(STALL_LIMIT_MS - 1)

        changeAppState('background')
        advance(STALL_LIMIT_MS)
        expect(result.current).toBe(false)

        changeAppState('active')
        advance(STALL_LIMIT_MS - 1)
        expect(result.current).toBe(false)
        advance(1)
        expect(result.current).toBe(true)
    })

    it('waits for the first foreground when the launch began in the background', () => {
        AppState.currentState = 'background'
        const { result } = render(true)

        advance(STALL_LIMIT_MS)
        expect(result.current).toBe(false)

        changeAppState('active')
        advance(STALL_LIMIT_MS)
        expect(result.current).toBe(true)
    })

    it('keeps counting through an iOS overlay', () => {
        const { result } = render(true)
        advance(STALL_LIMIT_MS - 1)

        changeAppState('inactive')
        changeAppState('active')
        advance(1)

        expect(result.current).toBe(true)
    })
})
