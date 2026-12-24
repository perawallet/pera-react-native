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

const {
    mockRequestByType,
    mockOptIn,
    mockShowToast,
    mockShowError,
    SignRequestProposedError,
    UserRejectedSigningError,
} = vi.hoisted(() => {
    class SignRequestProposedError extends Error {}
    class UserRejectedSigningError extends Error {}
    return {
        mockRequestByType: vi.fn(),
        mockOptIn: vi.fn(),
        mockShowToast: vi.fn(),
        mockShowError: vi.fn(),
        SignRequestProposedError,
        UserRejectedSigningError,
    }
})

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetStore: () => ({ requestByType: mockRequestByType }),
}))
vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAssetOptInMutation: () => ({ optIn: mockOptIn }),
}))
vi.mock('@perawallet/wallet-core-signing', () => ({
    SignRequestProposedError,
    UserRejectedSigningError,
}))
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}))
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))
vi.mock('@hooks/useLanguage')

const { mockPlaySuccess, mockHandleSubmitError } = vi.hoisted(() => ({
    mockPlaySuccess: vi.fn(),
    mockHandleSubmitError: vi.fn(),
}))

vi.mock('@hooks/useTransactionOutcomeHaptics', () => ({
    useTransactionOutcomeHaptics: () => ({
        playSuccess: mockPlaySuccess,
        handleSubmitError: mockHandleSubmitError,
    }),
}))

import { useAssetOptInDeeplink } from '../useAssetOptInDeeplink'

const ASSET_ID = '31566704'
const LINK_ADDRESS = 'LINK_ADDRESS'
const PICKED_ADDRESS = 'PICKED_ADDRESS'

describe('useAssetOptInDeeplink', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockOptIn.mockResolvedValue({ txIds: ['TX1'] })
    })

    it('uses the link address, skips the picker, confirms, and opts in', async () => {
        mockRequestByType.mockResolvedValueOnce(1000n) // confirmation sheet

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        // Only the confirmation sheet — no account-selection sheet.
        expect(mockRequestByType).toHaveBeenCalledTimes(1)
        expect(mockRequestByType).toHaveBeenCalledWith(
            'asset-opt-in',
            {
                assetId: ASSET_ID,
                accountAddress: LINK_ADDRESS,
                scope: expect.objectContaining({ chainId: 'algorand' }),
            },
            expect.anything(),
        )
        expect(mockOptIn).toHaveBeenCalledWith({
            sender: LINK_ADDRESS,
            assetId: BigInt(ASSET_ID),
            maxFee: 1000n,
        })
        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'success' }),
        )
    })

    it('prompts for an account when the link carries no address, then opts in with the chosen account', async () => {
        mockRequestByType
            .mockResolvedValueOnce(PICKED_ADDRESS) // account selection
            .mockResolvedValueOnce(1000n) // confirmation

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({ chainId: 'algorand', assetId: ASSET_ID })
        })

        expect(mockRequestByType).toHaveBeenNthCalledWith(
            1,
            'asset-opt-in-account-selection',
            { chainId: 'algorand' },
            expect.anything(),
        )
        expect(mockOptIn).toHaveBeenCalledWith({
            sender: PICKED_ADDRESS,
            assetId: BigInt(ASSET_ID),
            maxFee: 1000n,
        })
    })

    it('aborts without opting in when the account picker is dismissed', async () => {
        mockRequestByType.mockResolvedValueOnce(undefined) // dismissed picker

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({ chainId: 'algorand', assetId: ASSET_ID })
        })

        expect(mockRequestByType).toHaveBeenCalledTimes(1)
        expect(mockOptIn).not.toHaveBeenCalled()
    })

    it('aborts without opting in when the confirmation is dismissed', async () => {
        mockRequestByType.mockResolvedValueOnce(undefined) // confirmation dismissed

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockOptIn).not.toHaveBeenCalled()
    })

    it('surfaces a readable error when the opt-in mutation throws (e.g. already opted in)', async () => {
        mockRequestByType.mockResolvedValueOnce(1000n)
        const optInError = new Error(
            'Account is already opted in to this asset',
        )
        mockOptIn.mockRejectedValueOnce(optInError)

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockShowError).toHaveBeenCalledWith(
            optInError,
            'add_asset.opt_in.failed_title',
        )
        expect(mockShowToast).not.toHaveBeenCalled()
    })

    it('plays the success haptic with the success toast', async () => {
        mockRequestByType.mockResolvedValueOnce(1000n)
        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockPlaySuccess).toHaveBeenCalledTimes(1)
        expect(mockHandleSubmitError).not.toHaveBeenCalled()
    })

    it('hands a failed opt-in to the submit-error haptic, but not a cancelled one', async () => {
        const optInError = new Error('refused')
        mockRequestByType.mockResolvedValue(1000n)
        mockOptIn
            .mockRejectedValueOnce(optInError)
            .mockRejectedValueOnce(new UserRejectedSigningError())
        const { result } = renderHook(() => useAssetOptInDeeplink())
        const run = () =>
            act(async () => {
                await result.current({
                    chainId: 'algorand',
                    assetId: ASSET_ID,
                    address: LINK_ADDRESS,
                })
            })

        await run()
        expect(mockHandleSubmitError).toHaveBeenCalledWith(optInError)

        mockHandleSubmitError.mockClear()
        await run()

        expect(mockHandleSubmitError).not.toHaveBeenCalled()
        expect(mockPlaySuccess).not.toHaveBeenCalled()
    })

    it('does nothing on a chain whose assets need no opt-in', async () => {
        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'ethereum',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockRequestByType).not.toHaveBeenCalled()
        expect(mockOptIn).not.toHaveBeenCalled()
    })

    it('stays silent when the user rejects signing', async () => {
        mockRequestByType.mockResolvedValueOnce(1000n)
        mockOptIn.mockRejectedValueOnce(new UserRejectedSigningError())

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockShowError).not.toHaveBeenCalled()
        expect(mockShowToast).not.toHaveBeenCalled()
    })

    it('stays silent when the opt-in goes to co-signers', async () => {
        mockRequestByType.mockResolvedValueOnce(1000n)
        mockOptIn.mockRejectedValueOnce(new SignRequestProposedError())

        const { result } = renderHook(() => useAssetOptInDeeplink())

        await act(async () => {
            await result.current({
                chainId: 'algorand',
                assetId: ASSET_ID,
                address: LINK_ADDRESS,
            })
        })

        expect(mockShowError).not.toHaveBeenCalled()
        expect(mockShowToast).not.toHaveBeenCalled()
    })
})
