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
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    requirePinVerification: vi.fn(),
    deleteAllData: vi.fn(),
    resetOnboarding: vi.fn(),
}))

vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => mocks.requirePinVerification,
}))

vi.mock('@hooks/useDeleteAllData', () => ({
    useDeleteAllData: () => ({ deleteAllData: mocks.deleteAllData }),
}))

vi.mock('@modules/onboarding', () => ({
    useOnboardingStore: {
        getState: () => ({ resetState: mocks.resetOnboarding }),
    },
}))

import { useSettingsRemoveWalletScreen } from '../useSettingsRemoveWalletScreen'

describe('useSettingsRemoveWalletScreen', () => {
    beforeEach(() => {
        mocks.requirePinVerification.mockResolvedValue(true)
        mocks.deleteAllData.mockResolvedValue(undefined)
    })

    it('wipes nothing when the PIN is not verified', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        await act(() => result.current.confirm())

        expect(mocks.deleteAllData).not.toHaveBeenCalled()
        expect(mocks.resetOnboarding).not.toHaveBeenCalled()
        expect(result.current.isRemoving).toBe(false)
    })

    it('wipes once after the PIN, then resets onboarding', async () => {
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        await act(() => result.current.confirm())

        expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)
        expect(
            mocks.requirePinVerification.mock.invocationCallOrder[0],
        ).toBeLessThan(mocks.deleteAllData.mock.invocationCallOrder[0]!)
        expect(mocks.deleteAllData.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.resetOnboarding.mock.invocationCallOrder[0]!,
        )
    })

    it('asks for the PIN and wipes once for a double confirm', async () => {
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        await act(() =>
            Promise.all([result.current.confirm(), result.current.confirm()]),
        )

        expect(mocks.requirePinVerification).toHaveBeenCalledTimes(1)
        expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)
    })

    it('reports removing while the wipe runs', async () => {
        let finishWipe = () => {}
        mocks.deleteAllData.mockReturnValue(
            new Promise<void>(resolve => {
                finishWipe = resolve
            }),
        )
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        let pending: Promise<void> = Promise.resolve()
        await act(async () => {
            pending = result.current.confirm()
        })
        expect(result.current.isRemoving).toBe(true)

        await act(async () => {
            finishWipe()
            await pending
        })
        expect(result.current.isRemoving).toBe(false)
    })

    it('still resets onboarding when the wipe fails part-way', async () => {
        mocks.deleteAllData.mockRejectedValue(new Error('keystore'))
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        await act(() => result.current.confirm())

        expect(mocks.resetOnboarding).toHaveBeenCalledTimes(1)
        expect(result.current.isRemoving).toBe(false)
    })

    it('can be confirmed again after a cancelled PIN', async () => {
        mocks.requirePinVerification.mockResolvedValueOnce(false)
        const { result } = renderHook(() => useSettingsRemoveWalletScreen())

        await act(() => result.current.confirm())
        await act(() => result.current.confirm())

        expect(mocks.requirePinVerification).toHaveBeenCalledTimes(2)
        expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)
    })
})
