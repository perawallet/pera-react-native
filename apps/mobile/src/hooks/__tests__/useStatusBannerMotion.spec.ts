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
import { OFFLINE_BANNER_COLLAPSE_MS } from '@constants/ui'
import { useStatusBannerMotion } from '../useStatusBannerMotion'

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))

describe('useStatusBannerMotion', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('collapses after the given time and keeps the explanation until the fade ends', () => {
        const { result } = renderHook(() => useStatusBannerMotion(true))
        act(() => result.current.expandFor(1000))

        advance(999)
        expect(result.current.isExpanded).toBe(true)

        advance(1)
        expect(result.current.isExpanded).toBe(false)
        expect(result.current.isExplanationRendered).toBe(true)

        advance(OFFLINE_BANNER_COLLAPSE_MS)
        expect(result.current.isExplanationRendered).toBe(false)
    })

    it('restarts the time when expanded again', () => {
        const { result } = renderHook(() => useStatusBannerMotion(true))
        act(() => result.current.expandFor(1000))
        advance(900)
        act(() => result.current.expandFor(1000))

        advance(900)
        expect(result.current.isExpanded).toBe(true)
    })

    it('drops the running time when collapsed early', () => {
        const { result } = renderHook(() => useStatusBannerMotion(true))
        act(() => result.current.expandFor(1000))
        act(() => result.current.collapse())
        expect(result.current.isExpanded).toBe(false)

        act(() => result.current.expandFor(5000))
        advance(1000)
        expect(result.current.isExpanded).toBe(true)
    })
})
