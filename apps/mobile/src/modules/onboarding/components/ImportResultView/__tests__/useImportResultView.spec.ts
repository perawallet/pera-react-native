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
import {
    useImportResultView,
    type ImportResultCopy,
} from '../useImportResultView'

const mocks = vi.hoisted(() => ({
    success: vi.fn(),
    exitAccountFlow: vi.fn(),
    exitFailedAccountFlow: vi.fn(),
    onReset: vi.fn(),
}))

vi.mock('@hooks/useHaptics', () => {
    const haptics = { success: mocks.success }
    return { useHaptics: () => haptics }
})

vi.mock('@hooks/useLanguage')

vi.mock('@modules/onboarding/hooks', () => ({
    useExitAccountFlow: () => ({
        exitAccountFlow: mocks.exitAccountFlow,
        exitFailedAccountFlow: mocks.exitFailedAccountFlow,
    }),
}))

const copy = new Proxy({} as ImportResultCopy, {
    get: (_target, name) => name,
})

const renderResult = ([
    importedCount,
    skippedDuplicateCount,
    failedCount,
]: readonly [number, number, number]) =>
    renderHook(() =>
        useImportResultView({
            copy,
            importedCount,
            skippedDuplicateCount,
            failedCount,
            onReset: mocks.onReset,
        }),
    )

describe('useImportResultView', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it.each([
        ['every account imported', [2, 0, 0], 'success', 'successTitle', 1],
        ['some failed', [1, 0, 1], 'warning', 'partialTitle', 0],
        ['nothing new', [0, 2, 0], 'warning', 'nothingNewTitle', 0],
        [
            'nothing new but some failed',
            [0, 2, 1],
            'warning',
            'nothingNewTitle',
            0,
        ],
        ['all failed', [0, 0, 2], 'error', 'failedTitle', 0],
    ] as const)(
        'describes %s and plays the success haptic only for a full import',
        (_case, counts, variant, title, hapticCount) => {
            const { result, rerender } = renderResult(counts)
            rerender()

            expect(result.current).toMatchObject({ variant, title })
            expect(mocks.success).toHaveBeenCalledTimes(hapticCount)
        },
    )

    it('wipes the flow and leaves it as failed when no account came in', () => {
        const { result } = renderResult([0, 0, 2])

        act(() => result.current.handleDone())

        expect(mocks.onReset).toHaveBeenCalledOnce()
        expect(mocks.exitFailedAccountFlow).toHaveBeenCalledOnce()
        expect(mocks.exitAccountFlow).not.toHaveBeenCalled()
    })

    it('says accounts are missing when nothing new came in but some failed', () => {
        const { result } = renderResult([0, 2, 1])

        act(() => result.current.handleDone())

        expect(result.current.body).toBe('partialBody')
        expect(mocks.exitFailedAccountFlow).toHaveBeenCalledOnce()
        expect(mocks.exitAccountFlow).not.toHaveBeenCalled()
    })

    it('wipes the flow before leaving it', () => {
        const { result } = renderResult([1, 0, 0])

        act(() => result.current.handleDone())

        expect(mocks.onReset).toHaveBeenCalledOnce()
        expect(mocks.onReset.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.exitAccountFlow.mock.invocationCallOrder[0],
        )
    })
})
