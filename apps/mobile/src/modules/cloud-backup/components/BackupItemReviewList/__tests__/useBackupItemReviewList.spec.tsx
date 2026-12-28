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

import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useBackupItemReviewList } from '../useBackupItemReviewList'

import type { ReactElement } from 'react'

const { requestMock } = vi.hoisted(() => ({
    requestMock: vi.fn(
        async (_request: { contents: ReactElement }): Promise<unknown> => true,
    ),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: requestMock }),
}))

vi.mock('@hooks/useLanguage')

const renderList = (kind: 'contact' | 'passkey') => {
    const deleteFromBackup = vi.fn()
    const { result } = renderHook(() =>
        useBackupItemReviewList({
            kind,
            hasNotBackedUpItems: true,
            deleteFromBackup,
        }),
    )
    return { result, deleteFromBackup }
}

beforeEach(() => {
    vi.clearAllMocks()
    requestMock.mockResolvedValue(true)
})

describe.each(['contact', 'passkey'] as const)(
    'useBackupItemReviewList for a %s',
    kind => {
        test('asks about its own kind before deleting from the backup', async () => {
            const { result, deleteFromBackup } = renderList(kind)

            await act(() => result.current.onDelete('gone'))

            expect(requestMock.mock.calls[0][0].contents.props).toEqual({
                title: `cloud_backup.${kind}s.delete_sheet_title`,
                message: `cloud_backup.${kind}s.delete_sheet_body`,
            })
            expect(deleteFromBackup).toHaveBeenCalledWith('gone')
        })

        test('leaves the backup alone when the sheet is dismissed', async () => {
            requestMock.mockResolvedValue(undefined)
            const { result, deleteFromBackup } = renderList(kind)

            await act(() => result.current.onDelete('gone'))

            expect(deleteFromBackup).not.toHaveBeenCalled()
        })
    },
)
