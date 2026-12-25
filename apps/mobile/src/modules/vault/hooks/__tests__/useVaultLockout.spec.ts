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

const getLockoutRemainingSeconds = vi.hoisted(() => vi.fn())
vi.mock('@perawallet/wallet-extension-vault-chrome', () => ({
    getLockoutRemainingSeconds,
}))

import { useVaultLockout } from '../useVaultLockout.web'

const renderLockout = async () => {
    const view = renderHook(() => useVaultLockout())
    await act(async () => {})
    return view
}

describe('useVaultLockout', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        getLockoutRemainingSeconds.mockResolvedValue(0)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('shows a lockout that was already running, from the first checked render on', async () => {
        getLockoutRemainingSeconds.mockResolvedValue(15)
        const checkedWith: number[] = []
        renderHook(() => {
            const lockout = useVaultLockout()
            if (lockout.isLockoutChecked)
                checkedWith.push(lockout.lockoutSeconds)
        })
        await act(async () => {})

        expect(new Set(checkedWith)).toEqual(new Set([15]))
    })

    it('counts down and reads the lockout again at zero', async () => {
        const { result } = await renderLockout()
        act(() => result.current.startLockout(2))
        expect(result.current.lockoutSeconds).toBe(2)

        await act(() => vi.advanceTimersByTimeAsync(1000))
        expect(result.current.lockoutSeconds).toBe(1)
        getLockoutRemainingSeconds.mockClear()
        await act(() => vi.advanceTimersByTimeAsync(1000))

        expect(result.current.lockoutSeconds).toBe(0)
        expect(getLockoutRemainingSeconds).toHaveBeenCalledOnce()
    })

    it('refreshLockout picks up a lockout the last attempt started', async () => {
        const { result } = await renderLockout()
        getLockoutRemainingSeconds.mockResolvedValue(30)

        await act(() => result.current.refreshLockout())

        expect(result.current.lockoutSeconds).toBe(30)
    })

    it('stays usable when the lockout cannot be read', async () => {
        getLockoutRemainingSeconds.mockRejectedValue(new Error('storage'))
        const { result } = await renderLockout()

        await act(() => result.current.refreshLockout())

        expect(result.current.isLockoutChecked).toBe(true)
        expect(result.current.lockoutSeconds).toBe(0)
    })
})
