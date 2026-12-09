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

const mockCheckPinEnabled = vi.fn()
vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: () => ({ checkPinEnabled: mockCheckPinEnabled }),
}))

import { usePinVerificationStore } from '../usePinVerificationStore'
import { useRequirePinVerification } from '../useRequirePinVerification'

const isSheetOpen = () => usePinVerificationStore.getState().isOpen

// The user answers, then the sheet finishes closing.
const answer = (isVerified: boolean) => {
    const { requestId, close, finish } = usePinVerificationStore.getState()
    close(requestId, isVerified)
    finish(requestId)
}

describe('useRequirePinVerification', () => {
    beforeEach(() => {
        usePinVerificationStore.getState().resetState()
        mockCheckPinEnabled.mockResolvedValue(true)
    })

    it('resolves true without a sheet when no PIN is set', async () => {
        mockCheckPinEnabled.mockResolvedValue(false)

        const { result } = renderHook(() => useRequirePinVerification())

        await expect(result.current()).resolves.toBe(true)
        expect(isSheetOpen()).toBe(false)
    })

    it('opens the verify sheet and resolves true once verified', async () => {
        const { result } = renderHook(() => useRequirePinVerification())

        const verified = result.current()
        await waitFor(() => expect(isSheetOpen()).toBe(true))
        answer(true)

        await expect(verified).resolves.toBe(true)
        expect(isSheetOpen()).toBe(false)
    })

    it('resolves false when the sheet is dismissed', async () => {
        const { result } = renderHook(() => useRequirePinVerification())

        const verified = result.current()
        await waitFor(() => expect(isSheetOpen()).toBe(true))
        answer(false)

        await expect(verified).resolves.toBe(false)
    })

    it('fails an earlier request that a newer one replaces', async () => {
        const { result } = renderHook(() => useRequirePinVerification())

        const first = result.current()
        await waitFor(() => expect(isSheetOpen()).toBe(true))
        const second = result.current()

        await expect(first).resolves.toBe(false)
        answer(true)
        await expect(second).resolves.toBe(true)
    })

    it('fails a pending request when the wallet is wiped', async () => {
        const { result } = renderHook(() => useRequirePinVerification())

        const verified = result.current()
        await waitFor(() => expect(isSheetOpen()).toBe(true))
        usePinVerificationStore.getState().resetState()

        await expect(verified).resolves.toBe(false)
        expect(isSheetOpen()).toBe(false)
    })
})
