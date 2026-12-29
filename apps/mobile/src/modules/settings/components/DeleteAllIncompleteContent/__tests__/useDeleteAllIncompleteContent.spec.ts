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

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type {
    LeftoverDataRetry,
    LeftoverDataRetryResult,
} from '@modules/settings/utils/leftoverDataRetry'
import { useDeleteAllIncompleteContent } from '../useDeleteAllIncompleteContent'

const mockDismiss = vi.hoisted(() => vi.fn())
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetResult: () => ({ dismiss: mockDismiss, resolve: vi.fn() }),
}))

const makeRetry = (): LeftoverDataRetry => ({
    run: vi.fn(async (): Promise<LeftoverDataRetryResult> => 'cleared'),
    isRevoked: () => false,
    dispose: vi.fn(),
})

describe('useDeleteAllIncompleteContent', () => {
    beforeEach(() => {
        mockDismiss.mockClear()
    })

    it('is retrying until the run answers, and a second tap does not run it again', async () => {
        let answer = (_result: LeftoverDataRetryResult) => {}
        const retry = makeRetry()
        vi.mocked(retry.run).mockReturnValue(
            new Promise(resolve => {
                answer = resolve
            }),
        )
        const { result } = renderHook(() =>
            useDeleteAllIncompleteContent(retry),
        )
        expect(result.current.status).toBe('idle')

        let first: Promise<void> | undefined
        await act(async () => {
            first = result.current.handleRetry()
            void result.current.handleRetry()
        })
        expect(result.current.status).toBe('retrying')
        expect(retry.run).toHaveBeenCalledTimes(1)

        await act(async () => {
            answer('cleared')
            await first
        })
        expect(result.current.status).toBe('cleared')
    })

    it('can be retried again after a failure', async () => {
        const retry = makeRetry()
        vi.mocked(retry.run).mockResolvedValueOnce('failed')
        const { result } = renderHook(() =>
            useDeleteAllIncompleteContent(retry),
        )

        await act(() => result.current.handleRetry())
        expect(result.current.status).toBe('failed')

        await act(() => result.current.handleRetry())
        expect(result.current.status).toBe('cleared')
    })

    it('closes itself when the retry is refused', async () => {
        const retry = makeRetry()
        vi.mocked(retry.run).mockResolvedValue('refused')
        const { result } = renderHook(() =>
            useDeleteAllIncompleteContent(retry),
        )

        await act(() => result.current.handleRetry())

        expect(mockDismiss).toHaveBeenCalledTimes(1)
    })

    it('closes on request, and disposes the retry once the sheet is gone', () => {
        const retry = makeRetry()
        const { result, unmount } = renderHook(() =>
            useDeleteAllIncompleteContent(retry),
        )

        result.current.handleClose()
        expect(mockDismiss).toHaveBeenCalledTimes(1)
        expect(retry.dispose).not.toHaveBeenCalled()

        unmount()
        expect(retry.dispose).toHaveBeenCalledTimes(1)
    })
})
