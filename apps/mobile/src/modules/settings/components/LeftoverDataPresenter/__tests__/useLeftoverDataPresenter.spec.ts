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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { clearAllStores } from '@perawallet/wallet-core-shared'
import { useLeftoverDataStore } from '@modules/settings/hooks/useLeftoverDataStore'
import type { LeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'
import { useLeftoverDataPresenter } from '../useLeftoverDataPresenter'

// The global mock registers no store.
vi.unmock('@perawallet/wallet-core-shared')

const mockRequest = vi.hoisted(() => vi.fn())
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mockRequest }),
}))
vi.mock('@modules/settings/utils/leftoverDataSheet', () => ({
    leftoverDataSheetRequest: (retry: unknown) => ({ contents: retry }),
}))

const makeRetry = (isRevoked = false): LeftoverDataRetry => ({
    run: vi.fn(),
    isRevoked: () => isRevoked,
    dispose: vi.fn(),
})

const hold = (retry: LeftoverDataRetry) =>
    act(() => useLeftoverDataStore.getState().setRetry(retry))

describe('useLeftoverDataPresenter', () => {
    let close = () => {}

    beforeEach(() => {
        useLeftoverDataStore.setState({ retry: null })
        mockRequest.mockReset().mockImplementation(
            () =>
                new Promise<void>(resolve => {
                    close = resolve
                }),
        )
    })

    it('opens nothing while no retry is held', () => {
        renderHook(() => useLeftoverDataPresenter())

        expect(mockRequest).not.toHaveBeenCalled()
    })

    it('opens the sheet once for a retry held before or after it mounts', () => {
        const retry = makeRetry()
        hold(retry)

        const { rerender } = renderHook(() => useLeftoverDataPresenter())
        rerender()

        expect(mockRequest).toHaveBeenCalledExactlyOnceWith({
            contents: retry,
        })
    })

    it('drops a revoked retry without opening anything', () => {
        const retry = makeRetry(true)
        renderHook(() => useLeftoverDataPresenter())

        hold(retry)

        expect(mockRequest).not.toHaveBeenCalled()
        expect(retry.dispose).toHaveBeenCalled()
        expect(useLeftoverDataStore.getState().retry).toBeNull()
    })

    it('empties the store once the sheet closes', async () => {
        renderHook(() => useLeftoverDataPresenter())
        hold(makeRetry())

        await act(async () => close())

        expect(useLeftoverDataStore.getState().retry).toBeNull()
    })

    it('disposes and drops the retry when it unmounts', () => {
        const retry = makeRetry()
        const { unmount } = renderHook(() => useLeftoverDataPresenter())
        hold(retry)

        unmount()

        expect(retry.dispose).toHaveBeenCalled()
        expect(useLeftoverDataStore.getState().retry).toBeNull()
    })

    it('drops the retry when the sheet cannot be requested', async () => {
        const retry = makeRetry()
        mockRequest.mockRejectedValue(new Error('no host'))
        renderHook(() => useLeftoverDataPresenter())

        hold(retry)
        await act(async () => {})

        expect(retry.dispose).toHaveBeenCalled()
        expect(useLeftoverDataStore.getState().retry).toBeNull()
    })

    // A wipe clears every store, so a notice ignored until then is dropped too.
    it('disposes a held retry when the stores are cleared', () => {
        const retry = makeRetry()
        hold(retry)

        act(() => clearAllStores())

        expect(retry.dispose).toHaveBeenCalled()
        expect(useLeftoverDataStore.getState().retry).toBeNull()
    })
})
