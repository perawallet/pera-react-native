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

import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHasAccounts } from '@perawallet/wallet-core-accounts'
import { isEarlierKeystoreReadable } from '@perawallet/wallet-extension-provider'
import { readPendingWipe } from '@hooks/useDeleteAllData'
import { useEarlierKeystorePrompt } from '../useEarlierKeystorePrompt'

vi.mock('@hooks/useDeleteAllData', () => ({
    readPendingWipe: vi.fn(() => null),
}))

describe('useEarlierKeystorePrompt', () => {
    beforeEach(() => {
        vi.mocked(useHasAccounts).mockReturnValue(true)
        vi.mocked(isEarlierKeystoreReadable)
            .mockReset()
            .mockResolvedValue(false)
    })

    it('is due once the earlier key reads', async () => {
        vi.mocked(isEarlierKeystoreReadable).mockResolvedValue(true)

        const { result } = renderHook(() => useEarlierKeystorePrompt())

        await waitFor(() => expect(result.current.isDue).toBe(true))
    })

    it('is due with the last account removed, too', async () => {
        vi.mocked(useHasAccounts).mockReturnValue(false)
        vi.mocked(isEarlierKeystoreReadable).mockResolvedValue(true)

        const { result } = renderHook(() => useEarlierKeystorePrompt())

        await waitFor(() => expect(result.current.isDue).toBe(true))
    })

    it('does not survive a wipe', async () => {
        vi.mocked(isEarlierKeystoreReadable).mockResolvedValue(true)
        const { result, rerender } = renderHook(() =>
            useEarlierKeystorePrompt(),
        )
        await waitFor(() => expect(result.current.isDue).toBe(true))

        vi.mocked(readPendingWipe).mockReturnValue('duress')
        vi.mocked(useHasAccounts).mockReturnValue(false)
        rerender()
        expect(result.current.isDue).toBe(false)
        expect(isEarlierKeystoreReadable).toHaveBeenCalledOnce()
        vi.mocked(readPendingWipe).mockReturnValue(null)

        vi.mocked(isEarlierKeystoreReadable).mockResolvedValue(false)
        vi.mocked(useHasAccounts).mockReturnValue(true)
        rerender()
        await waitFor(() =>
            expect(isEarlierKeystoreReadable).toHaveBeenCalledTimes(2),
        )
        expect(result.current.isDue).toBe(false)
    })

    it('is not due when the check fails', async () => {
        vi.mocked(isEarlierKeystoreReadable).mockRejectedValue(new Error('x'))

        const { result } = renderHook(() => useEarlierKeystorePrompt())

        await waitFor(() =>
            expect(isEarlierKeystoreReadable).toHaveBeenCalledOnce(),
        )
        expect(result.current.isDue).toBe(false)
    })
})
