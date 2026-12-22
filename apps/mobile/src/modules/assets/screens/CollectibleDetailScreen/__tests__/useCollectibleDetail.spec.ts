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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { registerAlgorandAccountsAdapter } from '@test-utils/algorandAccountsAdapter'
import { registerEthereumChain } from '@test-utils/chain-fixtures'
import { registerEthereumAccountsAdapter } from '@test-utils/ethereumAccountsAdapter'
import { useHiddenTokensStore } from '@perawallet/wallet-core-accounts'
import { act, renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useCollectibleDetail } from '../useCollectibleDetail'
import type {
    CollectibleMedia,
    PeraAsset,
} from '@perawallet/wallet-core-assets'
import {
    SignRequestProposedError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import { MediaPermissionDeniedError } from '@utils/mediaErrors'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { shareText } from '@utils/shareText'

const mockCopyToClipboard = vi.fn()
const mockShowToast = vi.fn()
const mockErrorToast = vi.fn()
const mockShowError = vi.fn()
const mockOpenURL = vi.fn().mockResolvedValue(true)
const mockOptOut = vi.fn()
const mockGoBack = vi.fn()
const mockCanGoBack = vi.fn(() => true)
const mockRequestBottomSheet = vi.fn()
const mockGetImageBase64 = vi.fn()
const mockSaveImageToDevice = vi.fn()

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mockRequestBottomSheet }),
    useBottomSheetResult: () => ({ resolve: vi.fn(), dismiss: vi.fn() }),
}))

// Mutable capability map: mutate `mockCapabilities` per test to simulate the
// native-shaped (true) and web-shaped (false) route capability maps without
// re-mocking.
const { mockCapabilities } = vi.hoisted(() => ({
    mockCapabilities: { inAppWebView: true },
}))

vi.mock('@routes/capabilities', () => ({
    routeCapabilities: mockCapabilities,
}))

vi.mock('@utils/getImageBase64', () => ({
    getImageBase64: (...args: unknown[]) => mockGetImageBase64(...args),
}))

vi.mock('@utils/saveImageToDevice', () => ({
    saveImageToDevice: (...args: unknown[]) => mockSaveImageToDevice(...args),
}))

vi.mock(
    '@modules/assets/screens/FullScreenMediaViewer/FullScreenMediaViewer',
    () => ({
        FullScreenMediaViewer: () => null,
    }),
)

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        goBack: mockGoBack,
        canGoBack: mockCanGoBack,
    }),
    createNavigationContainerRef: vi.fn(() => ({})),
    NavigationContainer: ({ children }: { children: unknown }) => children,
    NavigationIndependentTree: ({ children }: { children: unknown }) =>
        children,
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAssetOptOutMutation: () => ({
        optOut: mockOptOut,
        isLoading: false,
        isError: false,
        error: null,
    }),
}))

vi.mock('@hooks/useClipboard', () => ({
    useClipboard: () => ({ copyToClipboard: mockCopyToClipboard }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        showToast: mockShowToast,
        errorToast: mockErrorToast,
    }),
}))

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@hooks/useLanguage')

vi.mock('react-native', () => ({
    Linking: { openURL: (...args: unknown[]) => mockOpenURL(...args) },
    Platform: { OS: 'ios' },
}))

vi.mock('@utils/shareText', () => ({
    shareText: vi.fn(),
}))

vi.mock('expo-clipboard', () => ({
    setImageAsync: vi.fn(),
}))

const mockHaptics = vi.hoisted(() => ({ copy: vi.fn(), success: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

// lottie-react-native ships .tsx source under lib/commonjs that vitest can't
// parse as JS. We never actually render the bottom sheet's processing screen
// in this test, so a noop stub is sufficient.
vi.mock('lottie-react-native', () => ({
    default: () => null,
}))

const mockUseSingleAssetDetailsQuery = vi.fn()
const mockUseSelectedAccount = vi.fn()
const mockUseAllAccounts = vi.fn()
const mockUseAccountAssetBalanceQuery = vi.fn()

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const actual = (await importOriginal()) as Record<string, unknown>
    return {
        ...actual,
        useSingleAssetDetailsQuery: (...args: unknown[]) =>
            mockUseSingleAssetDetailsQuery(...args),
    }
})

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual = (await importOriginal()) as Record<string, unknown>
    return {
        ...actual,
        useSelectedAccount: (...args: unknown[]) =>
            mockUseSelectedAccount(...args),
        useAllAccounts: (...args: unknown[]) => mockUseAllAccounts(...args),
        useAccountAssetBalanceQuery: (...args: unknown[]) =>
            mockUseAccountAssetBalanceQuery(...args),
        // The real check asks the chain's assets adapter for the native id,
        // which this spec doesn't register.
        canHideHolding: (chainId: string) => chainId === 'ethereum',
    }
})

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const actual = (await importOriginal()) as Record<string, unknown>
    return {
        ...actual,
        truncateAlgorandAddress: (address: string) =>
            address.length > 11
                ? `${address.slice(0, 5)}...${address.slice(-5)}`
                : address,
    }
})

const makeCollectibleAsset = (): PeraAsset => ({
    assetId: '12345',
    name: 'Cool NFT',
    decimals: 0,
    totalSupply: new Decimal(1),
    creator: { address: 'CREATOR_ADDRESS' },
    peraMetadata: {
        isDeleted: false,
        verificationTier: 'verified',
        type: 'collectible',
        explorerUrl: 'https://explorer.perawallet.app/asset/12345',
        projectUrl: 'https://coolnfts.io',
        collectible: {
            title: 'Cool NFT #42',
            standard: 'arc3',
            primaryImage: 'https://example.com/nft.png',
            mediaType: 'image',
            explorerUrl: 'https://explorer.perawallet.app/asset/12345',
            collection: { name: 'Cool Collection' },
            description: 'A very cool NFT',
            traits: [
                { displayName: 'Background', displayValue: 'Blue' },
                { displayName: 'Rarity', displayValue: 'Rare' },
            ],
            media: [
                {
                    type: 'image',
                    previewUrl: 'https://example.com/preview.png',
                    downloadUrl: 'https://example.com/full.png',
                    extension: 'png',
                },
            ],
        },
    },
})

const makeAssetWithMedia = (
    media: Array<Omit<CollectibleMedia, 'extension'> & { extension?: string }>,
    primaryImage?: string,
): PeraAsset =>
    ({
        assetId: '12345',
        name: 'Cool NFT',
        decimals: 0,
        totalSupply: new Decimal(1),
        creator: { address: 'CREATOR_ADDRESS' },
        peraMetadata: {
            isDeleted: false,
            verificationTier: 'verified',
            type: 'collectible',
            collectible: {
                title: 'Cool NFT #42',
                standard: 'arc3',
                primaryImage,
                mediaType: 'image',
                media: media.map(m => ({ extension: 'bin', ...m })),
            },
        },
    }) as PeraAsset

describe('useCollectibleDetail', () => {
    const mockAccount = {
        id: 'account',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: { address: 'ACCOUNT_ADDRESS', keyPairId: 'account-key' },
        },
    }

    beforeEach(() => {
        vi.clearAllMocks()
        registerAlgorandAccountsAdapter()
        useRemoteConfigStore.getState().resetState()
        Object.assign(mockCapabilities, { inAppWebView: true })
        mockGetImageBase64.mockResolvedValue('base64data')
        mockSaveImageToDevice.mockResolvedValue(undefined)
        mockUseSelectedAccount.mockReturnValue(mockAccount)
        mockUseAllAccounts.mockReturnValue([mockAccount])
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(1), nativeValue: new Decimal(0) },
        })
        mockUseSingleAssetDetailsQuery.mockReturnValue({
            data: makeCollectibleAsset(),
            isPending: false,
        })
    })

    it('returns collectible data from asset', () => {
        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.collectible?.title).toBe('Cool NFT #42')
        expect(result.current.collectible?.collection?.name).toBe(
            'Cool Collection',
        )
    })

    it('returns traits and media', () => {
        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.traits).toHaveLength(2)
        expect(result.current.traits[0].displayName).toBe('Background')
        expect(result.current.media).toHaveLength(1)
        expect(result.current.media[0].extension).toBe('png')
    })

    it('returns isPending when loading', () => {
        mockUseSingleAssetDetailsQuery.mockReturnValue({
            data: undefined,
            isPending: true,
        })

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.isPending).toBe(true)
        expect(result.current.asset).toBeUndefined()
    })

    it('reports owned state when account has a positive balance', () => {
        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.isOptedIn).toBe(true)
        expect(result.current.isOwned).toBe(true)
        expect(result.current.isOptedInNotOwned).toBe(false)
    })

    it('reports opted-in-not-owned when balance exists with amount 0', () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(0), nativeValue: new Decimal(0) },
        })

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.isOptedIn).toBe(true)
        expect(result.current.isOwned).toBe(false)
        expect(result.current.isOptedInNotOwned).toBe(true)
    })

    it('reports not opted in when balance query returns null', () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({ data: null })

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        expect(result.current.isOptedIn).toBe(false)
        expect(result.current.isOwned).toBe(false)
        expect(result.current.isOptedInNotOwned).toBe(false)
    })

    it('opts out the asset and navigates back on success', async () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(0), nativeValue: new Decimal(0) },
        })
        mockRequestBottomSheet.mockResolvedValueOnce(1000n)
        mockOptOut.mockResolvedValueOnce({ txIds: ['TX1'] })

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        await result.current.handleOptOutPressed()

        expect(mockOptOut).toHaveBeenCalledWith({
            sender: 'ACCOUNT_ADDRESS',
            assetId: BigInt('12345'),
            creator: 'CREATOR_ADDRESS',
            maxFee: 1000n,
        })
        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'success' }),
        )
        expect(mockGoBack).toHaveBeenCalled()
    })

    it('shows an error toast when opt-out fails', async () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(0), nativeValue: new Decimal(0) },
        })
        mockRequestBottomSheet.mockResolvedValueOnce(1000n)
        const optOutError = new Error('signing rejected')
        mockOptOut.mockRejectedValueOnce(optOutError)

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        await result.current.handleOptOutPressed()

        expect(mockShowError).toHaveBeenCalledWith(
            optOutError,
            'asset_opt_out.error',
        )
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    it('does not show an error toast when user cancels the signing overlay', async () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(0), nativeValue: new Decimal(0) },
        })
        mockRequestBottomSheet.mockResolvedValueOnce(1000n)
        mockOptOut.mockRejectedValueOnce(new UserRejectedSigningError())

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        await result.current.handleOptOutPressed()

        expect(mockShowError).not.toHaveBeenCalled()
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    it('does not show an error toast when the opt-out goes to co-signers', async () => {
        mockUseAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal(0), nativeValue: new Decimal(0) },
        })
        mockRequestBottomSheet.mockResolvedValueOnce(1000n)
        mockOptOut.mockRejectedValueOnce(new SignRequestProposedError())

        const { result } = renderHook(() =>
            useCollectibleDetail('12345', 'algorand'),
        )

        await result.current.handleOptOutPressed()

        expect(mockShowError).not.toHaveBeenCalled()
        expect(mockGoBack).not.toHaveBeenCalled()
    })

    describe('hiding', () => {
        const ETH_ADDRESS = `0x${'a'.repeat(40)}`
        const ETH_NFT_ID = '0xabc:7'
        const ethAccount = {
            id: 'eth',
            custody: { kind: 'local', seed: null },
            chains: {
                ethereum: { address: ETH_ADDRESS, keyPairId: 'eth-key' },
            },
        }

        beforeEach(() => {
            registerEthereumChain()
            registerEthereumAccountsAdapter()
            useHiddenTokensStore.getState().resetState()
            mockUseSelectedAccount.mockReturnValue(ethAccount)
        })

        const menuLabelsOf = (items: { label: string }[]) =>
            items.map(item => item.label)

        it('offers Hide NFT for a held NFT on a chain that receives unasked assets', () => {
            const { result } = renderHook(() =>
                useCollectibleDetail(ETH_NFT_ID, 'ethereum'),
            )

            expect(menuLabelsOf(result.current.headerMenuItems)).toEqual([
                'nft_visibility.hide',
            ])
        })

        it('offers no menu on a chain where the user opts in to each asset', () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.headerMenuItems).toEqual([])
        })

        it('offers no menu for an NFT the account does not hold', () => {
            mockUseAccountAssetBalanceQuery.mockReturnValue({ data: null })

            const { result } = renderHook(() =>
                useCollectibleDetail(ETH_NFT_ID, 'ethereum'),
            )

            expect(result.current.headerMenuItems).toEqual([])
        })

        it('hides the NFT, says how to see it again, then offers Unhide NFT', () => {
            const { result } = renderHook(() =>
                useCollectibleDetail(ETH_NFT_ID, 'ethereum'),
            )

            act(() => result.current.headerMenuItems[0].onPress())

            expect(
                Object.values(useHiddenTokensStore.getState().hiddenTokens).map(
                    byAddress => byAddress[ETH_ADDRESS],
                ),
            ).toEqual([[ETH_NFT_ID]])
            expect(mockShowToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    body: 'nft_visibility.hidden_toast_body',
                }),
            )
            expect(menuLabelsOf(result.current.headerMenuItems)).toEqual([
                'nft_visibility.unhide',
            ])
        })
    })

    it('returns empty traits and media when collectible is undefined', () => {
        mockUseSingleAssetDetailsQuery.mockReturnValue({
            data: {
                assetId: '99999',
                name: 'Unknown',
                decimals: 0,
                totalSupply: new Decimal(1),
                creator: { address: '' },
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'unverified',
                    type: 'collectible',
                },
            },
            isPending: false,
        })

        const { result } = renderHook(() =>
            useCollectibleDetail('99999', 'algorand'),
        )

        expect(result.current.traits).toEqual([])
        expect(result.current.media).toEqual([])
        expect(result.current.collectible).toBeUndefined()
    })

    describe('hasImage', () => {
        it('is true when an image media item is present', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    {
                        type: 'image',
                        downloadUrl: 'https://example.com/full.png',
                        extension: 'png',
                    },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasImage).toBe(true)
        })

        it('is true when only a primaryImage is present (no image media)', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia(
                    [
                        {
                            type: 'video',
                            downloadUrl: 'https://example.com/v.mp4',
                        },
                    ],
                    'https://example.com/primary.png',
                ),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasImage).toBe(true)
        })

        it('is false for a video-only collectible without a primaryImage', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    { type: 'video', downloadUrl: 'https://example.com/v.mp4' },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasImage).toBe(false)
        })

        it('is false for an empty media list without a primaryImage', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasImage).toBe(false)
        })
    })

    describe('hasSaveableMedia', () => {
        it('is true for image media with a download URL', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    {
                        type: 'image',
                        downloadUrl: 'https://example.com/full.png',
                        extension: 'png',
                    },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasSaveableMedia).toBe(true)
        })

        it('is true for video media with only a preview URL', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    {
                        type: 'video',
                        previewUrl: 'https://example.com/preview.png',
                    },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasSaveableMedia).toBe(true)
        })

        it('falls back to primaryImage when no media is directly saveable', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia(
                    [
                        {
                            type: 'model',
                            downloadUrl: 'https://example.com/m.glb',
                        },
                    ],
                    'https://example.com/primary.png',
                ),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasSaveableMedia).toBe(true)
        })

        it('is false for a model-only collectible without a primaryImage', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    { type: 'model', downloadUrl: 'https://example.com/m.glb' },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            expect(result.current.hasSaveableMedia).toBe(false)
        })
    })

    describe('handleCopyImage', () => {
        it('copies the image bytes to the clipboard when a URL is available', async () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            mockHaptics.copy.mockClear()
            await result.current.handleCopyImage()

            expect(mockGetImageBase64).toHaveBeenCalledWith(
                'https://example.com/full.png',
                'collectible_12345',
            )
            expect(mockHaptics.copy).toHaveBeenCalledTimes(1)
            expect(mockShowToast).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'success' }),
            )
        })

        it('names the file after an id with a slash without the slash', async () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('0xabc/42', 'algorand'),
            )

            await result.current.handleCopyImage()

            expect(mockGetImageBase64).toHaveBeenCalledWith(
                'https://example.com/full.png',
                'collectible_0xabc_42',
            )
        })

        it('shows an error toast when fetching the image fails', async () => {
            mockGetImageBase64.mockRejectedValueOnce(new Error('network error'))

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            await result.current.handleCopyImage()

            expect(mockErrorToast).toHaveBeenCalledWith(
                'asset_details.collectible.image_copy_failed',
                '',
            )
        })
    })

    describe('handleSaveImage', () => {
        it('saves the saveable media to the device when a URL is available', async () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            mockHaptics.success.mockClear()
            await result.current.handleSaveImage()

            expect(mockSaveImageToDevice).toHaveBeenCalledWith(
                'https://example.com/full.png',
                'collectible_12345.png',
            )
            expect(mockHaptics.success).toHaveBeenCalledTimes(1)
            expect(mockShowToast).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'success' }),
            )
        })

        it('saves an id with a slash under a file name without it', async () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('0xabc/42', 'algorand'),
            )

            await result.current.handleSaveImage()

            expect(mockSaveImageToDevice).toHaveBeenCalledWith(
                'https://example.com/full.png',
                'collectible_0xabc_42.png',
            )
        })

        it('bails out without saving when there is no saveable media URL', async () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    { type: 'model', downloadUrl: 'https://example.com/m.glb' },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            await result.current.handleSaveImage()

            expect(mockSaveImageToDevice).not.toHaveBeenCalled()
        })

        it('shows a permission-denied toast when the device denies the save', async () => {
            mockSaveImageToDevice.mockRejectedValueOnce(
                new MediaPermissionDeniedError(),
            )

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            await result.current.handleSaveImage()

            expect(mockErrorToast).toHaveBeenCalledWith(
                'asset_details.collectible.media_permission_denied',
                '',
            )
        })

        it('shows a generic failure toast for any other save error', async () => {
            mockSaveImageToDevice.mockRejectedValueOnce(new Error('disk full'))

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            await result.current.handleSaveImage()

            expect(mockErrorToast).toHaveBeenCalledWith(
                'asset_details.collectible.media_save_failed',
                '',
            )
        })
    })

    describe('handleModelPress', () => {
        it('opens the model viewer with the model download URL', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    { type: 'model', downloadUrl: 'https://example.com/m.glb' },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            act(() => {
                result.current.handleModelPress()
            })

            expect(result.current.modelViewerModal.isOpen).toBe(true)
            expect(result.current.modelViewerUrl).toBe(
                'https://example.com/m.glb',
            )
        })

        it('does not open the viewer when the model has no download URL', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    {
                        type: 'model',
                        previewUrl: 'https://example.com/m-preview.png',
                    },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            result.current.handleModelPress()

            expect(result.current.modelViewerModal.isOpen).toBe(false)
            expect(result.current.modelViewerUrl).toBeUndefined()
        })

        describe('capability gating (inAppWebView)', () => {
            it('keeps the model in `media` when inAppWebView is on (native)', () => {
                mockUseSingleAssetDetailsQuery.mockReturnValue({
                    data: makeAssetWithMedia([
                        {
                            type: 'model',
                            downloadUrl: 'https://example.com/m.glb',
                        },
                    ]),
                    isPending: false,
                })

                const { result } = renderHook(() =>
                    useCollectibleDetail('12345', 'algorand'),
                )

                expect(result.current.media.some(m => m.type === 'model')).toBe(
                    true,
                )
            })

            it('drops the model from `media` when inAppWebView is off (web)', () => {
                Object.assign(mockCapabilities, { inAppWebView: false })
                mockUseSingleAssetDetailsQuery.mockReturnValue({
                    data: makeAssetWithMedia([
                        {
                            type: 'model',
                            downloadUrl: 'https://example.com/m.glb',
                        },
                    ]),
                    isPending: false,
                })

                const { result } = renderHook(() =>
                    useCollectibleDetail('12345', 'algorand'),
                )

                expect(result.current.media.some(m => m.type === 'model')).toBe(
                    false,
                )
            })

            it('does not open the viewer when inAppWebView is off, even with a valid model URL', () => {
                Object.assign(mockCapabilities, { inAppWebView: false })
                mockUseSingleAssetDetailsQuery.mockReturnValue({
                    data: makeAssetWithMedia([
                        {
                            type: 'model',
                            downloadUrl: 'https://example.com/m.glb',
                        },
                    ]),
                    isPending: false,
                })

                const { result } = renderHook(() =>
                    useCollectibleDetail('12345', 'algorand'),
                )

                act(() => {
                    result.current.handleModelPress()
                })

                expect(result.current.modelViewerModal.isOpen).toBe(false)
                expect(result.current.modelViewerUrl).toBeUndefined()
            })

            it('opens the raw model URL in a new tab when inAppWebView is off', () => {
                Object.assign(mockCapabilities, { inAppWebView: false })
                mockUseSingleAssetDetailsQuery.mockReturnValue({
                    data: makeAssetWithMedia([
                        {
                            type: 'model',
                            downloadUrl: 'https://example.com/m.glb',
                        },
                    ]),
                    isPending: false,
                })

                const { result } = renderHook(() =>
                    useCollectibleDetail('12345', 'algorand'),
                )

                act(() => {
                    result.current.handleModelPress()
                })

                expect(mockOpenURL).toHaveBeenCalledWith(
                    'https://example.com/m.glb',
                )
            })

            it('refuses a model URL that is not absolute https', () => {
                Object.assign(mockCapabilities, { inAppWebView: false })
                mockUseSingleAssetDetailsQuery.mockReturnValue({
                    data: makeAssetWithMedia([
                        {
                            type: 'model',
                            downloadUrl: 'algorand://ATTACKER?amount=1',
                        },
                    ]),
                    isPending: false,
                })

                const { result } = renderHook(() =>
                    useCollectibleDetail('12345', 'algorand'),
                )

                act(() => {
                    result.current.handleModelPress()
                })

                expect(mockOpenURL).not.toHaveBeenCalled()
            })
        })
    })

    describe('handleSendPressed', () => {
        it('requests the send sheet under its stable id so a repeat tap is ignored', () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            result.current.handleSendPressed()

            expect(mockRequestBottomSheet).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'send-funds' }),
            )
        })
    })

    describe('handleFullScreenPress', () => {
        it('opens the full-screen media viewer for a visual media index', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    {
                        type: 'image',
                        downloadUrl: 'https://example.com/full.png',
                        extension: 'png',
                    },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            result.current.handleFullScreenPress(0)

            expect(mockRequestBottomSheet).toHaveBeenCalledWith(
                expect.objectContaining({
                    options: expect.objectContaining({ size: 'full' }),
                }),
            )
        })

        it('does not open the viewer when there is no visual media', () => {
            mockUseSingleAssetDetailsQuery.mockReturnValue({
                data: makeAssetWithMedia([
                    { type: 'model', downloadUrl: 'https://example.com/m.glb' },
                ]),
                isPending: false,
            })

            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            result.current.handleFullScreenPress(0)

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })
    })

    it('offers opting out only while the manageAssets capability is on', () => {
        const { result } = renderHook(() =>
            useCollectibleDetail('123', 'algorand'),
        )
        expect(result.current.canManageAssets).toBe(true)

        act(() => setCapabilityOverrides({ manageAssets: false }))

        expect(result.current.canManageAssets).toBe(false)
    })

    it('offers sending only while the send capability is on', () => {
        const { result } = renderHook(() =>
            useCollectibleDetail('123', 'algorand'),
        )
        expect(result.current.canSend).toBe(true)

        act(() => setCapabilityOverrides({ send: false }))

        expect(result.current.canSend).toBe(false)
    })

    describe('share', () => {
        it("shares the chain descriptor's collectible URL for the scope", () => {
            const { result } = renderHook(() =>
                useCollectibleDetail('12345', 'algorand'),
            )

            act(() => result.current.handleSharePressed())

            const { scope } = result.current
            const expected = getChainDescriptor(
                scope.chainId,
            ).explorer.collectibleUrl(scope.networkId, '12345')
            expect(scope.chainId).toBe('algorand')
            expect(expected).toMatch(/\/asset\/12345$/)
            expect(shareText).toHaveBeenCalledWith(
                expect.objectContaining({ url: expected }),
            )
        })
    })
})
