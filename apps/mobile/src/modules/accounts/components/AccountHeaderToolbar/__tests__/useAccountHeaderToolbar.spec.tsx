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
import { useAccountHeaderToolbar } from '../useAccountHeaderToolbar'

const request = vi.fn()
vi.mock('@modules/bottom-sheet', async () => ({
    ...(await vi.importActual('@modules/bottom-sheet')),
    useBottomSheet: () => ({ request }),
}))

describe('useAccountHeaderToolbar', () => {
    beforeEach(() => vi.clearAllMocks())

    it('opens and closes the QR scanner', () => {
        const { result } = renderHook(() => useAccountHeaderToolbar())
        expect(result.current.isScannerOpen).toBe(false)

        act(() => result.current.openScanner())
        expect(result.current.isScannerOpen).toBe(true)

        act(() => result.current.closeScanner())
        expect(result.current.isScannerOpen).toBe(false)
    })

    it('opens the paste-link sheet', () => {
        const { result } = renderHook(() => useAccountHeaderToolbar())

        act(() => result.current.openPasteLink())

        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                options: {
                    size: 'auto',
                    enablePanDownToClose: true,
                    autoCreateContainer: false,
                },
            }),
        )
    })
})
