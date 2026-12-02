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
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { useQRScanSheet } from '../useQRScanSheet'

vi.mock('@perawallet/wallet-core-security', async () => {
    const { create } = await import('zustand')
    const useSecurityStore = create<{
        isAppLockActive: boolean
        setAppLockActive: (active: boolean) => void
    }>()(set => ({
        isAppLockActive: true,
        setAppLockActive: active => set({ isAppLockActive: active }),
    }))
    return {
        useSecurityStore,
        isAppLocked: () => useSecurityStore.getState().isAppLockActive,
    }
})

describe('useQRScanSheet', () => {
    beforeEach(() => {
        useSecurityStore.getState().setAppLockActive(false)
    })

    it('hands one code over once however often the frame loop reports it', () => {
        const onScanned = vi.fn()
        const { result } = renderHook(() =>
            useQRScanSheet({ isOpen: true, onScanned }),
        )

        act(() => {
            result.current.onBarcodeScanned([{ rawValue: 'ADDR' }])
            result.current.onBarcodeScanned([{ rawValue: 'ADDR' }])
        })

        expect(onScanned).toHaveBeenCalledTimes(1)
        expect(onScanned).toHaveBeenCalledWith('ADDR')
    })

    it('ignores a frame with no readable code', () => {
        const onScanned = vi.fn()
        const { result } = renderHook(() =>
            useQRScanSheet({ isOpen: true, onScanned }),
        )

        act(() => result.current.onBarcodeScanned([{}]))
        act(() => result.current.onBarcodeScanned([{ rawValue: 'ADDR' }]))

        expect(onScanned).toHaveBeenCalledTimes(1)
    })

    it('re-arms when the sheet opens again', () => {
        const onScanned = vi.fn()
        const { result, rerender } = renderHook(
            ({ isOpen }) => useQRScanSheet({ isOpen, onScanned }),
            { initialProps: { isOpen: true } },
        )

        act(() => result.current.onBarcodeScanned([{ rawValue: 'A' }]))
        rerender({ isOpen: false })
        rerender({ isOpen: true })
        act(() => result.current.onBarcodeScanned([{ rawValue: 'B' }]))

        expect(onScanned).toHaveBeenNthCalledWith(2, 'B')
    })

    it('stops the camera and drops scans while the app is locked', () => {
        const onScanned = vi.fn()
        const { result } = renderHook(() =>
            useQRScanSheet({ isOpen: true, onScanned }),
        )
        expect(result.current.isCameraActive).toBe(true)

        act(() => useSecurityStore.getState().setAppLockActive(true))
        act(() => result.current.onBarcodeScanned([{ rawValue: 'ADDR' }]))

        expect(result.current.isCameraActive).toBe(false)
        expect(onScanned).not.toHaveBeenCalled()

        act(() => useSecurityStore.getState().setAppLockActive(false))
        act(() => result.current.onBarcodeScanned([{ rawValue: 'ADDR' }]))

        expect(result.current.isCameraActive).toBe(true)
        expect(onScanned).toHaveBeenCalledExactlyOnceWith('ADDR')
    })
})
