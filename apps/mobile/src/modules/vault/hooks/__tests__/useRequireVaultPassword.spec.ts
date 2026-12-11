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

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { request } = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request }),
}))
vi.mock('../../components/VaultPasswordPrompt', () => ({
    VaultPasswordPrompt: () => null,
}))

import { useRequireVaultPassword } from '../useRequireVaultPassword'

describe('useRequireVaultPassword', () => {
    beforeEach(() => {
        request.mockReset()
    })

    it('opens a sheet only the prompt can close, with its footer pinned', async () => {
        request.mockResolvedValue(true)
        const { result } = renderHook(() => useRequireVaultPassword())

        await result.current.requireVaultPassword('Reveal recovery phrase')

        expect(request.mock.calls[0][0].options).toEqual({
            size: 'auto',
            enablePanDownToClose: false,
            enableCloseOnBackdropPress: false,
            autoCreateContainer: false,
        })
    })

    it('passes the description to the prompt', async () => {
        request.mockResolvedValue(true)
        const { result } = renderHook(() => useRequireVaultPassword())

        await result.current.requireVaultPassword('Reveal recovery phrase')

        expect(request.mock.calls[0][0].contents.props).toEqual({
            description: 'Reveal recovery phrase',
        })
    })

    it('returns true once the password verifies', async () => {
        request.mockResolvedValue(true)
        const { result } = renderHook(() => useRequireVaultPassword())

        await expect(result.current.requireVaultPassword('x')).resolves.toBe(
            true,
        )
    })

    it('returns false when the sheet closes without a result', async () => {
        request.mockResolvedValue(undefined)
        const { result } = renderHook(() => useRequireVaultPassword())

        await expect(result.current.requireVaultPassword('x')).resolves.toBe(
            false,
        )
    })
})
