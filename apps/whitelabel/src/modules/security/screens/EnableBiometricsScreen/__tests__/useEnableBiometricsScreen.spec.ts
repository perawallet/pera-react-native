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

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    checkBiometricsAvailable: vi.fn(),
    enableBiometrics: vi.fn(),
    navigation: { navigate: vi.fn(), replace: vi.fn() },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    useBiometrics: () => ({
        checkBiometricsAvailable: mocks.checkBiometricsAvailable,
        enableBiometrics: mocks.enableBiometrics,
    }),
}))

import { useEnableBiometricsScreen } from '../useEnableBiometricsScreen'

describe('useEnableBiometricsScreen', () => {
    beforeEach(() => {
        mocks.checkBiometricsAvailable.mockResolvedValue(true)
        mocks.enableBiometrics.mockResolvedValue({ ok: true })
    })

    it('replaces itself with BackupIntro when biometrics are unavailable', async () => {
        mocks.checkBiometricsAvailable.mockResolvedValue(false)

        const { result } = renderHook(() => useEnableBiometricsScreen())

        await waitFor(() =>
            expect(mocks.navigation.replace).toHaveBeenCalledWith(
                'BackupIntro',
            ),
        )
        expect(result.current.isAvailable).toBe(false)
    })

    it('replaces itself with BackupIntro when the availability check fails', async () => {
        mocks.checkBiometricsAvailable.mockRejectedValue(new Error('no sensor'))

        renderHook(() => useEnableBiometricsScreen())

        await waitFor(() =>
            expect(mocks.navigation.replace).toHaveBeenCalledWith(
                'BackupIntro',
            ),
        )
    })

    it('offers biometrics once they are available', async () => {
        const { result } = renderHook(() => useEnableBiometricsScreen())

        await waitFor(() => expect(result.current.isAvailable).toBe(true))
        expect(mocks.navigation.replace).not.toHaveBeenCalled()
    })

    it('enables biometrics, then continues to BackupIntro', async () => {
        const { result } = renderHook(() => useEnableBiometricsScreen())
        await waitFor(() => expect(result.current.isAvailable).toBe(true))

        await act(() => result.current.enable())

        expect(mocks.enableBiometrics).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('BackupIntro')
        expect(mocks.enableBiometrics.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.navigation.navigate.mock.invocationCallOrder[0]!,
        )
    })

    it('still continues when the user declines the prompt', async () => {
        mocks.enableBiometrics.mockResolvedValue({
            ok: false,
            reason: 'declined',
        })
        const { result } = renderHook(() => useEnableBiometricsScreen())
        await waitFor(() => expect(result.current.isAvailable).toBe(true))

        await act(() => result.current.enable())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('BackupIntro')
    })

    it('runs one prompt for a double tap', async () => {
        const { result } = renderHook(() => useEnableBiometricsScreen())
        await waitFor(() => expect(result.current.isAvailable).toBe(true))

        await act(() =>
            Promise.all([result.current.enable(), result.current.enable()]),
        )

        expect(mocks.enableBiometrics).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.navigate).toHaveBeenCalledTimes(1)
    })

    it('skips straight to BackupIntro without a prompt', async () => {
        const { result } = renderHook(() => useEnableBiometricsScreen())

        act(() => result.current.skip())

        expect(mocks.enableBiometrics).not.toHaveBeenCalled()
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('BackupIntro')
    })
})
