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
import { act, renderHook } from '@test-utils/render'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { wipeMigratedLegacyData } from '@perawallet/wallet-core-migrate'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { useLegacyDataWipe } from '../useLegacyDataWipe'

vi.mock('@perawallet/wallet-core-migrate', () => ({
    wipeMigratedLegacyData: vi.fn().mockResolvedValue('wiped'),
}))

describe('useLegacyDataWipe', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.mocked(wipeMigratedLegacyData).mockClear()
        useSecurityStore.getState().setAppLockActive(false)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('waits while the migration gate is still busy', () => {
        renderHook(() => useLegacyDataWipe({ isEnabled: false }))
        vi.advanceTimersByTime(60_000)

        expect(wipeMigratedLegacyData).not.toHaveBeenCalled()
    })

    it('stays out of launch: nothing runs until the delay has passed', () => {
        renderHook(() => useLegacyDataWipe({ isEnabled: true }))

        vi.advanceTimersByTime(29_999)
        const callsDuringLaunch = vi.mocked(wipeMigratedLegacyData).mock.calls
            .length
        vi.advanceTimersByTime(1)

        expect(callsDuringLaunch).toBe(0)
        expect(wipeMigratedLegacyData).toHaveBeenCalledOnce()
    })

    it('waits for the app to be unlocked, then for the full delay', () => {
        useSecurityStore.getState().setAppLockActive(true)
        renderHook(() => useLegacyDataWipe({ isEnabled: true }))
        vi.advanceTimersByTime(60_000)
        const callsWhileLocked = vi.mocked(wipeMigratedLegacyData).mock.calls
            .length

        act(() => useSecurityStore.getState().setAppLockActive(false))
        vi.advanceTimersByTime(30_000)

        expect(callsWhileLocked).toBe(0)
        expect(wipeMigratedLegacyData).toHaveBeenCalledOnce()
    })

    it('runs once for the Algorand chain when enabled, not again on rerender', () => {
        const { rerender } = renderHook(
            ({ isEnabled }) => useLegacyDataWipe({ isEnabled, delayMs: 0 }),
            { initialProps: { isEnabled: false } },
        )

        rerender({ isEnabled: true })
        vi.advanceTimersByTime(0)
        rerender({ isEnabled: false })
        rerender({ isEnabled: true })
        vi.advanceTimersByTime(0)

        expect(wipeMigratedLegacyData).toHaveBeenCalledOnce()
        expect(wipeMigratedLegacyData).toHaveBeenCalledWith(
            getProvider().migration,
            'algorand',
        )
    })
})
