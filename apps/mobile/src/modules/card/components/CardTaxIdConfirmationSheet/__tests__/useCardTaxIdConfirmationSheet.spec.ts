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

import { renderHook } from '@test-utils/render'
import { act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    isPending: false,
    resolve: vi.fn(),
    dismiss: vi.fn(),
    showError: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-card', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-card')>()),
    useSetUserTaxIdMutation: () => ({
        mutateAsync: mocks.mutateAsync,
        isPending: mocks.isPending,
    }),
}))
vi.mock('../../../hooks', () => ({
    useCardErrorToast: () => mocks.showError,
}))
vi.mock('../../../hooks/useCardScope', () => ({
    useCardScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetResult: () => ({
        resolve: mocks.resolve,
        dismiss: mocks.dismiss,
    }),
}))

import { CardTaxIdInvalidError } from '@perawallet/wallet-core-card'
import { useCardTaxIdConfirmationSheet } from '../useCardTaxIdConfirmationSheet'

const INPUT = { tin: 'DE123', tinCountry: 'DE' }

describe('useCardTaxIdConfirmationSheet', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isPending = false
        mocks.mutateAsync.mockResolvedValue(undefined)
    })

    it('saves the tax ID and resolves the sheet as saved', async () => {
        const { result } = renderHook(() =>
            useCardTaxIdConfirmationSheet(INPUT),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.mutateAsync).toHaveBeenCalledWith(INPUT)
        expect(mocks.resolve).toHaveBeenCalledWith('saved')
    })

    it('resolves as invalid when Baanx refuses the format', async () => {
        mocks.mutateAsync.mockRejectedValue(new CardTaxIdInvalidError())
        const { result } = renderHook(() =>
            useCardTaxIdConfirmationSheet(INPUT),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.resolve).toHaveBeenCalledWith('invalid')
        expect(mocks.showError).not.toHaveBeenCalled()
    })

    it('keeps the sheet open and toasts on any other failure', async () => {
        const error = new Error('boom')
        mocks.mutateAsync.mockRejectedValue(error)
        const { result } = renderHook(() =>
            useCardTaxIdConfirmationSheet(INPUT),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.showError).toHaveBeenCalledWith(error)
        expect(mocks.resolve).not.toHaveBeenCalled()
    })

    it('ignores a tap while the save is in flight', async () => {
        mocks.isPending = true
        const { result } = renderHook(() =>
            useCardTaxIdConfirmationSheet(INPUT),
        )
        await act(async () => {
            result.current.onConfirm()
        })

        expect(mocks.mutateAsync).not.toHaveBeenCalled()
    })
})
