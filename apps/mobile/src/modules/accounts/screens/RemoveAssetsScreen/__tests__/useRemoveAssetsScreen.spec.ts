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

import { renderHook, act } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { useRemoveAssetsScreen } from '../useRemoveAssetsScreen'
import type { PWFlatListRef } from '@components/core'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    SignRequestProposedError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

const mockAccount = {
    id: 'test',
    name: 'Test',
    custody: { kind: 'watch' },
    chains: { algorand: { address: 'test-address' } },
}

const mockAssetBalances = [
    {
        assetId: '0',
        amount: new Decimal('1000'),
        nativeValue: new Decimal('1000'),
    },
    { assetId: '123', amount: new Decimal(0), nativeValue: new Decimal(0) },
    { assetId: '456', amount: new Decimal(0), nativeValue: new Decimal(0) },
    {
        assetId: '789',
        amount: new Decimal('500'),
        nativeValue: new Decimal('500'),
    },
]

const { mockGetSelectedAccount } = vi.hoisted(() => ({
    mockGetSelectedAccount: vi.fn(
        () => mockAccount as Nullable<typeof mockAccount>,
    ),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useAccountsStore: vi.fn((selector: (state: unknown) => unknown) =>
            selector({ getSelectedAccount: mockGetSelectedAccount }),
        ),
        useAccountBalancesQuery: vi.fn(() => ({
            accountBalances: new Map([
                ['test-address', { assetBalances: mockAssetBalances }],
            ]),
        })),
    }
})

vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-assets')
    >()),
    useIsNativeAssetId: () => (id: unknown) => id != null && String(id) === '0',
    isNativeAssetId: (_chainId: string, id: string) => id === '0',
    useAssetsQuery: vi.fn(() => ({ data: new Map() })),
    useNativeAsset: () => ({ decimals: 6 }),
}))

const { mockOptOut, PartialAssetOptOutError } = vi.hoisted(() => ({
    PartialAssetOptOutError: class extends Error {
        constructor(
            readonly removedAssetIds: string[],
            override readonly cause: unknown,
        ) {
            super()
        }
    },
    mockOptOut: vi.fn().mockResolvedValue({ txIds: ['tx1'] }),
}))

vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-signing')
    >()),
    useFeeConfig: () => ({ minTxnFee: 1000n }),
    useMinFeeForSender: () => ({ minFee: 3000n }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    PartialAssetOptOutError,
    useAssetOptOutMutation: () => ({
        optOut: mockOptOut,
        isLoading: false,
        isError: false,
        error: null,
    }),
}))

vi.mock('@hooks/useLanguage')

const { mockShowToast, mockShowError } = vi.hoisted(() => ({
    mockShowToast: vi.fn(),
    mockShowError: vi.fn(),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}))

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

describe('useRemoveAssetsScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockGetSelectedAccount.mockReturnValue(mockAccount)
    })

    it('filters out ALGO and non-zero balance assets', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        expect(result.current.removableAssets).toHaveLength(2)
        expect(result.current.removableAssets[0].assetId).toBe('123')
        expect(result.current.removableAssets[1].assetId).toBe('456')
    })

    it('initially has no assets selected', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        expect(result.current.selectedAssetIds.size).toBe(0)
    })

    it('has isAllSelected as false initially', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        expect(result.current.isAllSelected).toBe(false)
    })

    it('adds an asset to selection via handleToggleSelect', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })

        expect(result.current.selectedAssetIds.has('123')).toBe(true)
        expect(result.current.selectedAssetIds.size).toBe(1)
    })

    it('removes an already-selected asset via handleToggleSelect', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })
        act(() => {
            result.current.handleToggleSelect('123')
        })

        expect(result.current.selectedAssetIds.has('123')).toBe(false)
        expect(result.current.selectedAssetIds.size).toBe(0)
    })

    it('selects all removable assets via handleToggleSelectAll', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelectAll()
        })

        expect(result.current.selectedAssetIds.size).toBe(2)
        expect(result.current.selectedAssetIds.has('123')).toBe(true)
        expect(result.current.selectedAssetIds.has('456')).toBe(true)
        expect(result.current.isAllSelected).toBe(true)
    })

    it('deselects all when all are selected via handleToggleSelectAll', () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelectAll()
        })
        expect(result.current.isAllSelected).toBe(true)

        act(() => {
            result.current.handleToggleSelectAll()
        })

        expect(result.current.selectedAssetIds.size).toBe(0)
        expect(result.current.isAllSelected).toBe(false)
    })

    it('returns empty removableAssets when no account is selected', () => {
        mockGetSelectedAccount.mockReturnValue(null)

        const { result } = renderHook(() => useRemoveAssetsScreen())

        expect(result.current.removableAssets).toHaveLength(0)
    })

    it('calls optOut with correct params when handleRemoveSelected is invoked', async () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockOptOut).toHaveBeenCalledWith([
            {
                sender: 'test-address',
                assetId: BigInt('123'),
                creator: undefined,
                maxFee: 3000n,
            },
        ])
    })

    it('clears selection after successful opt-out', async () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
            result.current.handleToggleSelect('456')
        })
        expect(result.current.selectedAssetIds.size).toBe(2)

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(result.current.selectedAssetIds.size).toBe(0)
    })

    it('does not call optOut when no assets are selected', async () => {
        const { result } = renderHook(() => useRemoveAssetsScreen())

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockOptOut).not.toHaveBeenCalled()
    })

    it('does not call optOut when no account is selected', async () => {
        mockGetSelectedAccount.mockReturnValue(null)
        const { result } = renderHook(() => useRemoveAssetsScreen())

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockOptOut).not.toHaveBeenCalled()
    })

    it('passes creator address when asset metadata is available', async () => {
        const { useAssetsQuery } =
            await import('@perawallet/wallet-core-assets')
        vi.mocked(useAssetsQuery).mockReturnValue({
            data: new Map([['123', { creator: { address: 'CREATOR_ADDR' } }]]),
        } as ReturnType<typeof useAssetsQuery>)

        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockOptOut).toHaveBeenCalledWith([
            {
                sender: 'test-address',
                assetId: BigInt('123'),
                creator: 'CREATOR_ADDR',
                maxFee: 3000n,
            },
        ])
    })

    it('filters out assets owned by the creator', async () => {
        const { useAssetsQuery } = vi.mocked(
            await import('@perawallet/wallet-core-assets'),
        )
        useAssetsQuery.mockReturnValue({
            data: new Map([
                ['123', { creator: { address: 'test-address' } }],
                ['456', { creator: { address: 'other-creator' } }],
            ]),
        } as unknown as ReturnType<typeof useAssetsQuery>)

        const { result } = renderHook(() => useRemoveAssetsScreen())

        expect(result.current.removableAssets).toHaveLength(1)
        expect(result.current.removableAssets[0].assetId).toBe('456')
    })

    it('shows success toast and scrolls the list back to the top after a successful opt-out', async () => {
        const scrollToOffset = vi.fn()
        const { result } = renderHook(() => useRemoveAssetsScreen())
        result.current.listRef.current = {
            scrollToOffset,
        } as unknown as PWFlatListRef

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'asset_opt_out.success',
                type: 'success',
            }),
        )
        await vi.waitFor(() =>
            expect(scrollToOffset).toHaveBeenCalledWith({
                offset: 0,
                animated: true,
            }),
        )
    })

    it('shows error toast and leaves the list where it is when optOut rejects', async () => {
        const optOutError = new Error('Rate limited')
        mockOptOut.mockRejectedValueOnce(optOutError)
        const scrollToOffset = vi.fn()
        const { result } = renderHook(() => useRemoveAssetsScreen())
        result.current.listRef.current = {
            scrollToOffset,
        } as unknown as PWFlatListRef

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockShowError).toHaveBeenCalledWith(
            optOutError,
            'asset_opt_out.error',
        )
        expect(scrollToOffset).not.toHaveBeenCalled()
    })

    it('does not show an error toast when user cancels the signing overlay', async () => {
        mockOptOut.mockRejectedValueOnce(new UserRejectedSigningError())

        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(mockShowError).not.toHaveBeenCalled()
    })

    describe('when only some of the assets were removed', () => {
        const removeBoth = async (cause: unknown) => {
            mockOptOut.mockRejectedValueOnce(
                new PartialAssetOptOutError(['123'], cause),
            )
            const { result } = renderHook(() => useRemoveAssetsScreen())
            act(() => {
                result.current.handleToggleSelect('123')
                result.current.handleToggleSelect('456')
            })
            await act(async () => {
                await result.current.handleRemoveSelected()
            })
            return result
        }

        it('keeps the rest selected and explains what stopped it', async () => {
            const cause = new Error('Rate limited')

            const result = await removeBoth(cause)

            expect([...result.current.selectedAssetIds]).toEqual(['456'])
            expect(mockShowError).toHaveBeenCalledWith(cause, undefined, {
                title: 'asset_opt_out.partial',
            })
        })

        it('says so when the user declined the rest', async () => {
            const result = await removeBoth(new UserRejectedSigningError())

            expect([...result.current.selectedAssetIds]).toEqual(['456'])
            expect(mockShowToast).toHaveBeenCalledWith({
                title: 'asset_opt_out.partial',
                body: '',
                type: 'info',
            })
            expect(mockShowError).not.toHaveBeenCalled()
        })
    })

    it('clears the selection without an error when the opt-outs go to co-signers', async () => {
        mockOptOut.mockRejectedValueOnce(new SignRequestProposedError())

        const { result } = renderHook(() => useRemoveAssetsScreen())

        act(() => {
            result.current.handleToggleSelect('123')
        })

        await act(async () => {
            await result.current.handleRemoveSelected()
        })

        expect(result.current.selectedAssetIds.size).toBe(0)
        expect(mockShowError).not.toHaveBeenCalled()
    })
})
