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

import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useLockoutView } from '../useLockoutView'

describe('useLockoutView', () => {
    it('does not reset anything when the reset is only requested', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())

        expect(result.current.isConfirmingReset).toBe(true)
        expect(onResetData).not.toHaveBeenCalled()
    })

    it('resets once the reset has been requested and confirmed', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())
        act(() => result.current.confirmReset())

        expect(onResetData).toHaveBeenCalledOnce()
    })

    it('ignores a confirmation that was never requested', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.confirmReset())

        expect(onResetData).not.toHaveBeenCalled()
    })

    it('leaves the data alone and returns to the lockout view on cancel', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())
        act(() => result.current.cancelReset())

        expect(result.current.isConfirmingReset).toBe(false)
        expect(onResetData).not.toHaveBeenCalled()
    })
})
