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
import type { MutableRefObject } from 'react'
import { renderHook, act } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import type { PWFlatListRef } from '@components/core'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
import { registerEthereumChain } from '@test-utils/chain-fixtures'
import { registerEthereumAccountsAdapter } from '@test-utils/ethereumAccountsAdapter'
import { useAssetListViewStore } from '../../../hooks/useAssetListViewStore'
import { useAccountNfts } from '../useAccountNfts'

const mockNavigate = vi.fn()
vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        navigate: mockNavigate,
    }),
    createNavigationContainerRef: () => ({
        isReady: () => false,
        navigate: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        current: null,
    }),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: vi.fn(),
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

const mockRefreshAccounts = vi.fn((_addresses: string[], _scope: unknown) =>
    Promise.resolve(),
)
const mockInvalidateQueries = vi.fn()
const mockRefreshOptions = vi.fn()

vi.mock('@perawallet/wallet-core-background', () => ({
    getSyncService: () => ({
        refreshAccounts: mockRefreshAccounts,
        refreshSources: (
            sources: { addresses: string[]; scope: unknown }[],
            options: unknown,
        ) => {
            mockRefreshOptions(options)
            return Promise.all(
                sources.map(({ addresses, scope }) =>
                    mockRefreshAccounts(addresses, scope),
                ),
            )
        },
        invalidateQueries: mockInvalidateQueries,
    }),
}))

vi.mock(
    '@perawallet/wallet-core-chain-algorand/blockchain',
    async importOriginal => ({
        ...(await importOriginal<
            typeof import('@perawallet/wallet-core-chain-algorand/blockchain')
        >()),
    }),
)

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<object>(
        '@perawallet/wallet-core-shared',
    )
    return {
        ...actual,
        useDebouncedValue: (value: unknown) => value,
    }
})

const mockUseSelectedAccount = vi.fn()
const mockUseAccountCollectiblesQuery = vi.fn()
const mockUseCanSignWith = vi.fn()
const mockUseHoldingAcquisitionOrderQuery = vi.fn()

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useSelectedAccount: (...args: unknown[]) =>
            mockUseSelectedAccount(...args),
        useAccountCollectiblesQuery: (...args: unknown[]) => ({
            unrefreshedChainIds: new Set(),
            ...mockUseAccountCollectiblesQuery(...args),
        }),
        useCanSignWith: (...args: unknown[]) => mockUseCanSignWith(...args),
        useHoldingAcquisitionOrderQuery: (...args: unknown[]) =>
            mockUseHoldingAcquisitionOrderQuery(...args),
    }
})

const mockSetCollectibleSortMode = vi.fn()
const mockSetGalleryLayout = vi.fn()
const mockSetShowOptedIn = vi.fn()
let mockSortMode = 'titleAsc'
let mockGalleryLayout = 'grid'
let mockShowOptedIn = false
let mockShowSuspicious = false
let mockShowHidden = false

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-assets')>()
    return {
        ...actual,
        useCollectiblePreferencesStore: (
            selector: (state: Record<string, unknown>) => unknown,
        ) =>
            selector({
                collectibleSortMode: mockSortMode,
                galleryLayout: mockGalleryLayout,
                showOptedIn: mockShowOptedIn,
                showSuspicious: mockShowSuspicious,
                showHidden: mockShowHidden,
                setCollectibleSortMode: mockSetCollectibleSortMode,
                setGalleryLayout: mockSetGalleryLayout,
                setShowOptedIn: mockSetShowOptedIn,
            }),
    }
})

// Search, the opted-in filter and ordering happen in SQL — see the
// `getAccountCollectiblesLite` suite in the accounts package for those. These
// tests cover what the hook still owns: query wiring, the network chip, the
// hidden and suspicious filters, and the acquisition-order sort.
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' }
const ETHEREUM_MAINNET = { chainId: 'ethereum', networkId: 'mainnet' }

const makeRow = (assetId: string, title: string, scope = ALGORAND_MAINNET) => ({
    assetId,
    amount: new Decimal(1),
    decimals: 0,
    chainData: null,
    totalSupply: '1',
    name: `Asset ${title}`,
    unitName: 'NFT',
    url: null,
    metadata: null,
    peraMetadataJson: null,
    title,
    collectionName: null,
    verificationTier: 'unverified',
    isHidden: false,
    scope,
})

const createDeferred = () => {
    let resolve: () => void = () => {}
    const promise = new Promise<void>(res => {
        resolve = () => res()
    })
    return { promise, resolve }
}

const attachListRef = (listRef: MutableRefObject<PWFlatListRef | null>) => {
    const scrollToOffset = vi.fn()
    listRef.current = {
        scrollToOffset,
        scrollToIndex: vi.fn(),
        scrollToEnd: vi.fn(),
    }
    return scrollToOffset
}

// The reset is deferred a frame so it lands after FlashList's own layout pass.
const flushFrame = async () => {
    await act(async () => {
        await new Promise(resolve => requestAnimationFrame(() => resolve(null)))
    })
}

describe('useAccountNfts', () => {
    const ACCOUNT_ADDRESS =
        'ACCOUNT_ADDRESS_58_CHARS_LONG_AAAAAAAAAAAAAAAAAAAAAAAAAAA'
    const mockAccount = {
        id: 'account',
        custody: { kind: 'watch' },
        chains: { algorand: { address: ACCOUNT_ADDRESS } },
    }

    beforeEach(() => {
        vi.clearAllMocks()
        useRemoteConfigStore.getState().resetState()
        mockNavigate.mockReset()
        mockRefreshAccounts.mockResolvedValue(undefined)
        mockSortMode = 'titleAsc'
        mockGalleryLayout = 'grid'
        mockShowOptedIn = false
        mockShowSuspicious = false
        mockShowHidden = false
        mockUseSelectedAccount.mockReturnValue(mockAccount)
        useAssetListViewStore.setState({ selectedChainId: null })
        mockUseCanSignWith.mockReturnValue(true)
        mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
            acquisitionOrder: new Map<string, number>(),
            isPending: false,
        })
        mockUseAccountCollectiblesQuery.mockReturnValue({
            collectibles: [makeRow('100', 'Cool NFT'), makeRow('200', 'Zed')],
            isPending: false,
        })
    })

    describe('query wiring', () => {
        it('passes the selected account, sort mode and opted-in filter through', () => {
            renderHook(() => useAccountNfts())

            expect(mockUseAccountCollectiblesQuery).toHaveBeenCalledWith(
                [
                    {
                        address: ACCOUNT_ADDRESS,
                        scope: expect.objectContaining({ chainId: 'algorand' }),
                    },
                ],
                expect.objectContaining({
                    sortMode: 'titleAsc',
                    includeZeroBalance: false,
                }),
            )
        })

        it('shows opted-in-only collectibles when the preference is on', () => {
            mockShowOptedIn = true
            renderHook(() => useAccountNfts())

            expect(mockUseAccountCollectiblesQuery).toHaveBeenCalledWith(
                [
                    {
                        address: ACCOUNT_ADDRESS,
                        scope: expect.objectContaining({ chainId: 'algorand' }),
                    },
                ],
                expect.objectContaining({ includeZeroBalance: true }),
            )
        })

        it('passes the search term down so SQL narrows the read', () => {
            const { result } = renderHook(() => useAccountNfts())

            act(() => {
                result.current.setSearchFilter('cool')
            })

            expect(mockUseAccountCollectiblesQuery).toHaveBeenLastCalledWith(
                [
                    {
                        address: ACCOUNT_ADDRESS,
                        scope: expect.objectContaining({ chainId: 'algorand' }),
                    },
                ],
                expect.objectContaining({ search: 'cool' }),
            )
        })

        // Opt-in round lives in an indexer query, so SQL can't express it.
        it('leaves the SQL sort unset for recentlyAdded', () => {
            mockSortMode = 'recentlyAdded'
            renderHook(() => useAccountNfts())

            expect(mockUseAccountCollectiblesQuery).toHaveBeenCalledWith(
                [
                    {
                        address: ACCOUNT_ADDRESS,
                        scope: expect.objectContaining({ chainId: 'algorand' }),
                    },
                ],
                expect.objectContaining({ sortMode: undefined }),
            )
        })

        it('enables the acquisition order query only for the recentlyAdded mode', () => {
            renderHook(() => useAccountNfts())
            expect(mockUseHoldingAcquisitionOrderQuery).toHaveBeenCalledWith(
                ACCOUNT_ADDRESS,
                expect.objectContaining({ chainId: 'algorand' }),
                false,
            )

            mockSortMode = 'recentlyAdded'
            renderHook(() => useAccountNfts())
            expect(
                mockUseHoldingAcquisitionOrderQuery,
            ).toHaveBeenLastCalledWith(
                ACCOUNT_ADDRESS,
                expect.objectContaining({ chainId: 'algorand' }),
                true,
            )
        })

        it('returns the SQL order untouched for SQL-expressible modes', () => {
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '100',
                '200',
            ])
            expect(result.current.collectibleCount).toBe(2)
        })
    })

    describe('recentlyAdded ordering', () => {
        beforeEach(() => {
            mockSortMode = 'recentlyAdded'
        })

        it('puts the most recently acquired collectible first', () => {
            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map([
                    ['100', 10],
                    ['200', 99],
                ]),
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '200',
                '100',
            ])
        })

        it("applies the own chain's acquisition order only to that chain's rows", () => {
            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map([
                    ['100', 10],
                    ['200', 99],
                    ['300', 50],
                ]),
                isPending: false,
            })
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [
                    makeRow('100', 'Cool NFT'),
                    makeRow('200', 'Zed'),
                    {
                        ...makeRow('300', 'Other chain'),
                        scope: { chainId: 'ethereum', networkId: 'mainnet' },
                    },
                ],
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            // '300' sits on another chain, so the own chain's map says nothing
            // about it and it floats with the unknowns.
            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '300',
                '200',
                '100',
            ])
        })

        it('floats collectibles with no known acquisition order above the rest', () => {
            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map([['200', 5]]),
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '100',
                '200',
            ])
        })

        // QA regression: an NFT opted into seconds ago is already a
        // holding row (SQLite mirrors algod) but the lagging indexer has no
        // round for it yet. It must lead the list instantly, not sink.
        it('puts a fresh acquisition the chain does not know yet on top', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [
                    makeRow('900', 'Fresh Mint'),
                    makeRow('200', 'Zed'),
                    makeRow('100', 'Cool NFT'),
                ],
                isPending: false,
            })
            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map([
                    ['100', 50],
                    ['200', 99],
                ]),
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '900',
                '200',
                '100',
            ])
        })

        it('keeps the SQL order for collectibles that tie', () => {
            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map<string, number>(),
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles.map(c => c.assetId)).toEqual([
                '100',
                '200',
            ])
        })
    })

    // QA regression: sorting a freshly imported account left the user
    // in the middle of the list. A new sort is a new query key, so the rows go
    // through a gap before the reordered ones land; a reset driven off the rows
    // themselves reads that gap as "nothing changed" and never fires, leaving
    // FlashList to re-anchor on the old top row.
    describe('scroll reset when the requested view changes', () => {
        const rows = [makeRow('100', 'Cool NFT'), makeRow('200', 'Zed')]
        const reorderedRows = [
            makeRow('200', 'Zed'),
            makeRow('100', 'Cool NFT'),
        ]

        it('does not scroll on the first render', async () => {
            const { result } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            await flushFrame()

            expect(scrollToOffset).not.toHaveBeenCalled()
        })

        it('scrolls to the top once the rows for a new sort arrive after an empty tick', async () => {
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            mockSortMode = 'titleDesc'
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [],
                isPending: true,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).not.toHaveBeenCalled()

            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledWith({
                offset: 0,
                animated: false,
            })
        })

        it('waits for the new order instead of resetting on placeholder rows', async () => {
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            // The previous order, held on screen while the new one resolves.
            mockSortMode = 'titleDesc'
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: rows,
                isPending: false,
                isPlaceholderData: true,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).not.toHaveBeenCalled()

            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
                isPlaceholderData: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledTimes(1)
        })

        // A placeholder gap re-runs the effect, and its cleanup cancels the
        // frame the previous run scheduled. Recording the request as applied
        // before that frame ran made the cancellation permanent.
        it('still resets once the rows land if a placeholder gap cancelled the scheduled frame', async () => {
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            // The new order's rows land and schedule a reset for the next frame.
            mockSortMode = 'titleDesc'
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
                isPlaceholderData: false,
            })
            rerender()

            // A refetch re-enters the placeholder gap before that frame runs.
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
                isPlaceholderData: true,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).not.toHaveBeenCalled()

            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
                isPlaceholderData: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledTimes(1)
        })

        it('scrolls to the top when a search term narrows the list', async () => {
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            act(() => {
                result.current.setSearchFilter('cool')
            })
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [makeRow('100', 'Cool NFT')],
                isPending: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledWith({
                offset: 0,
                animated: false,
            })
        })

        // recentlyAdded is ordered by a separate indexer query, so its rows land
        // before the rounds that order them: the map arriving is a reorder too.
        it('scrolls to the top once the acquisition order reorders recentlyAdded', async () => {
            mockSortMode = 'recentlyAdded'
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            mockUseHoldingAcquisitionOrderQuery.mockReturnValue({
                acquisitionOrder: new Map([
                    ['100', 10],
                    ['200', 99],
                ]),
                isPending: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledWith({
                offset: 0,
                animated: false,
            })
        })

        it('does not scroll again while the same request re-renders', async () => {
            const { result, rerender } = renderHook(() => useAccountNfts())
            const scrollToOffset = attachListRef(result.current.flatListRef)

            mockSortMode = 'titleDesc'
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: reorderedRows,
                isPending: false,
            })
            rerender()
            await flushFrame()
            expect(scrollToOffset).toHaveBeenCalledTimes(1)

            // A sync invalidation re-reads the same request.
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [...reorderedRows],
                isPending: false,
            })
            rerender()
            await flushFrame()

            expect(scrollToOffset).toHaveBeenCalledTimes(1)
        })
    })

    describe('pending state', () => {
        it('reports the collectibles query pending state', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [],
                isPending: true,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.isPending).toBe(true)
            expect(result.current.collectibles).toHaveLength(0)
        })

        it('is settled once the read resolves', () => {
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.isPending).toBe(false)
        })
    })

    it('returns hasAccount false when no account selected', () => {
        mockUseSelectedAccount.mockReturnValue(null)
        mockUseAccountCollectiblesQuery.mockReturnValue({
            collectibles: [],
            isPending: false,
        })

        const { result } = renderHook(() => useAccountNfts())

        expect(result.current.hasAccount).toBe(false)
        expect(result.current.collectibles).toHaveLength(0)
    })

    it('reads gallery layout from store', () => {
        mockGalleryLayout = 'list'
        const { result } = renderHook(() => useAccountNfts())

        expect(result.current.galleryLayout).toBe('list')
    })

    it('calls store setter when setSortMode is invoked', () => {
        const { result } = renderHook(() => useAccountNfts())

        act(() => {
            result.current.setSortMode('titleDesc')
        })

        expect(mockSetCollectibleSortMode).toHaveBeenCalledWith('titleDesc')
    })

    it('calls store setter when setGalleryLayout is invoked', () => {
        const { result } = renderHook(() => useAccountNfts())

        act(() => {
            result.current.setGalleryLayout('list')
        })

        expect(mockSetGalleryLayout).toHaveBeenCalledWith('list')
    })

    it('navigates to CollectibleDetails on press', () => {
        const { result } = renderHook(() => useAccountNfts())

        act(() => {
            result.current.handlePress(result.current.collectibles[0])
        })

        expect(mockNavigate).toHaveBeenCalledWith('CollectibleDetails', {
            assetId: '100',
            chainId: 'algorand',
        })
    })

    it('reads nothing when nft is overridden off on the account chain', () => {
        act(() => setCapabilityOverrides({ nft: false }))

        renderHook(() => useAccountNfts())

        expect(mockUseAccountCollectiblesQuery).toHaveBeenLastCalledWith(
            [],
            expect.anything(),
        )
    })

    describe('pull to refresh', () => {
        it('refreshes the selected account through the sync service', async () => {
            const { result } = renderHook(() => useAccountNfts())

            await act(async () => {
                result.current.handleRefresh()
            })

            expect(mockRefreshAccounts).toHaveBeenCalledWith(
                [ACCOUNT_ADDRESS],
                { chainId: 'algorand', networkId: 'mainnet' },
            )
            expect(mockInvalidateQueries).not.toHaveBeenCalled()
        })

        it('asks the backend to skip its NFT cache', async () => {
            const { result } = renderHook(() => useAccountNfts())

            await act(async () => {
                result.current.handleRefresh()
            })

            expect(mockRefreshOptions).toHaveBeenCalledWith({
                isUserRefresh: true,
                isPull: true,
            })
        })

        it('reports isRefreshing while the sync refresh is in flight', async () => {
            const deferred = createDeferred()
            mockRefreshAccounts.mockReturnValue(deferred.promise)

            const { result } = renderHook(() => useAccountNfts())

            act(() => {
                result.current.handleRefresh()
            })
            expect(result.current.isRefreshing).toBe(true)

            await act(async () => {
                deferred.resolve()
                await deferred.promise
            })
            expect(result.current.isRefreshing).toBe(false)
        })
    })

    describe('canOptIn', () => {
        it('returns false for a signing account while manageAssets is off', () => {
            mockUseCanSignWith.mockReturnValue(true)
            setCapabilityOverrides({ manageAssets: false })
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.canOptIn).toBe(false)
        })

        it('returns true for signing accounts', () => {
            mockUseCanSignWith.mockReturnValue(true)
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.canOptIn).toBe(true)
        })

        it('returns false for non-signing accounts', () => {
            mockUseCanSignWith.mockReturnValue(false)
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.canOptIn).toBe(false)
        })

        it('returns false, and names the networks, when none of them shows NFTs', () => {
            mockUseCanSignWith.mockReturnValue(true)
            setCapabilityOverrides({ nft: false })
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.canOptIn).toBe(false)
            expect(result.current.unsupportedNetworkNames).toBe('Algorand')
        })
    })

    describe('networks', () => {
        const ETH_ADDRESS = `0x${'a'.repeat(40)}`
        const twoChainAccount = {
            ...mockAccount,
            chains: {
                algorand: { address: ACCOUNT_ADDRESS },
                ethereum: { address: ETH_ADDRESS },
            },
        }
        const algorandRow = makeRow('100', 'Algo NFT')
        const ethereumRow = makeRow('0xabc:1', 'Eth NFT', ETHEREUM_MAINNET)

        beforeEach(() => {
            registerEthereumChain()
            registerEthereumAccountsAdapter()
            mockUseSelectedAccount.mockReturnValue(twoChainAccount)
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [algorandRow, ethereumRow],
                isPending: false,
            })
        })

        it('names only registered networks, in registry order, when none shows NFTs', () => {
            setCapabilityOverrides({ nft: false })
            setCapabilityOverrides({ nft: false }, 'ethereum')
            mockUseSelectedAccount.mockReturnValue({
                ...mockAccount,
                chains: {
                    unregistered: { address: ETH_ADDRESS },
                    ethereum: { address: ETH_ADDRESS },
                    algorand: { address: ACCOUNT_ADDRESS },
                },
            })
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.unsupportedNetworkNames).toBe(
                'Algorand, Ethereum',
            )
        })

        it('names no networks for an account on none', () => {
            mockUseSelectedAccount.mockReturnValue({
                ...mockAccount,
                chains: {},
            })
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.unsupportedNetworkNames).toBeUndefined()
        })

        it('refreshes every network the gallery shows in one pull', async () => {
            const { result } = renderHook(() => useAccountNfts())

            await act(async () => {
                result.current.handleRefresh()
            })

            expect(mockRefreshAccounts).toHaveBeenCalledWith(
                [ACCOUNT_ADDRESS],
                expect.objectContaining({ chainId: 'algorand' }),
            )
            expect(mockRefreshAccounts).toHaveBeenCalledWith(
                [ETH_ADDRESS],
                expect.objectContaining({ chainId: 'ethereum' }),
            )
        })

        it('keeps the Algorand-only gallery for an account on one network', () => {
            mockUseSelectedAccount.mockReturnValue(mockAccount)
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.isMultiChain).toBe(false)
            expect(result.current.chainFilterOptions).toEqual([])
            expect(result.current.shouldShowNetwork).toBe(false)
        })

        it('offers a chip per network and names each NFT network on All', () => {
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.isMultiChain).toBe(true)
            expect(
                result.current.chainFilterOptions.map(option => option.value),
            ).toEqual([null, 'algorand', 'ethereum'])
            expect(result.current.collectibles).toEqual([
                algorandRow,
                ethereumRow,
            ])
            expect(result.current.shouldShowNetwork).toBe(true)
        })

        it('narrows the gallery to the picked network and drops the badge', () => {
            const { result } = renderHook(() => useAccountNfts())

            act(() => result.current.setSelectedChainId('ethereum'))

            expect(result.current.selectedChainId).toBe('ethereum')
            expect(result.current.collectibles).toEqual([ethereumRow])
            expect(result.current.shouldShowNetwork).toBe(false)
        })

        it('keeps the chips up on a picked network with no NFTs', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [algorandRow],
                isPending: false,
            })
            const { result } = renderHook(() => useAccountNfts())

            act(() => result.current.setSelectedChainId('ethereum'))

            expect(result.current.collectibles).toEqual([])
            expect(result.current.showEmptyState).toBe(false)
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.network_empty_title',
            )
        })

        it('shows the welcome state when no network holds an NFT, whatever chip is picked', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [],
                isPending: false,
            })
            const { result } = renderHook(() => useAccountNfts())

            act(() => result.current.setSelectedChainId('ethereum'))

            expect(result.current.showEmptyState).toBe(true)
        })

        it('reads a chip picked for a network without NFTs as All', () => {
            mockUseSelectedAccount.mockReturnValue(mockAccount)
            useAssetListViewStore.setState({ selectedChainId: 'ethereum' })
            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.selectedChainId).toBeNull()
        })

        it('reads a search miss as a search miss, not an empty network', () => {
            const { result } = renderHook(() => useAccountNfts())

            act(() => {
                result.current.setSelectedChainId('ethereum')
                result.current.setSearchFilter('nothing')
            })

            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.nomatch_title',
            )
        })
    })

    describe('suspicious NFTs', () => {
        const cleanRow = makeRow('100', 'Clean NFT')
        const suspiciousRow = {
            ...makeRow('200', 'Spam NFT'),
            verificationTier: 'suspicious',
        }

        it('hides suspicious NFTs unless the preference shows them', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [cleanRow, suspiciousRow],
                isPending: false,
            })

            const { result, rerender } = renderHook(() => useAccountNfts())
            expect(result.current.collectibles).toEqual([cleanRow])

            mockShowSuspicious = true
            rerender()
            expect(result.current.collectibles).toEqual([
                cleanRow,
                suspiciousRow,
            ])
        })

        it('keeps the header and points to the filter when every NFT is suspicious', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [suspiciousRow],
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles).toEqual([])
            expect(result.current.showEmptyState).toBe(false)
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.suspicious_hidden_title',
            )
            expect(result.current.listEmptyBody).toBe(
                'account_details.nfts.suspicious_hidden_body',
            )
        })

        it('points to the filter when the picked network holds only suspicious NFTs', () => {
            registerEthereumChain()
            registerEthereumAccountsAdapter()
            mockUseSelectedAccount.mockReturnValue({
                ...mockAccount,
                chains: {
                    algorand: { address: ACCOUNT_ADDRESS },
                    ethereum: { address: `0x${'a'.repeat(40)}` },
                },
            })
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [
                    cleanRow,
                    {
                        ...makeRow('0xabc:1', 'Eth spam', ETHEREUM_MAINNET),
                        verificationTier: 'suspicious',
                    },
                ],
                isPending: false,
            })
            const { result } = renderHook(() => useAccountNfts())

            act(() => result.current.setSelectedChainId('ethereum'))

            expect(result.current.collectibles).toEqual([])
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.suspicious_hidden_title',
            )
        })
    })

    describe('hidden NFTs', () => {
        const shownRow = makeRow('100', 'Kept NFT')
        const hiddenRow = { ...makeRow('200', 'Airdrop'), isHidden: true }

        it('leaves hidden NFTs out of the gallery and count unless the preference shows them', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [shownRow, hiddenRow],
                isPending: false,
            })

            const { result, rerender } = renderHook(() => useAccountNfts())
            expect(result.current.collectibles).toEqual([shownRow])
            expect(result.current.collectibleCount).toBe(1)

            mockShowHidden = true
            rerender()
            expect(result.current.collectibles).toEqual([shownRow, hiddenRow])
            expect(result.current.collectibleCount).toBe(2)
        })

        it('points to the filter when every NFT is hidden', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [hiddenRow],
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.collectibles).toEqual([])
            expect(result.current.showEmptyState).toBe(false)
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.user_hidden_title',
            )
            expect(result.current.listEmptyBody).toBe(
                'account_details.nfts.user_hidden_body',
            )
        })

        it('names the suspicious filter when the NFTs left after hiding are suspicious', () => {
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles: [
                    hiddenRow,
                    {
                        ...makeRow('300', 'Spam NFT'),
                        verificationTier: 'suspicious',
                    },
                ],
                isPending: false,
            })

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.suspicious_hidden_title',
            )
        })
    })

    describe('a failed NFT refresh', () => {
        const ETH_ADDRESS = `0x${'a'.repeat(40)}`
        const twoChainAccount = {
            ...mockAccount,
            chains: {
                algorand: { address: ACCOUNT_ADDRESS },
                ethereum: { address: ETH_ADDRESS },
            },
        }
        const algorandRow = makeRow('100', 'Algo NFT')
        const ethereumRow = makeRow('0xabc:1', 'Eth NFT', ETHEREUM_MAINNET)
        const failedOn = (
            collectibles: ReturnType<typeof makeRow>[],
            ...chainIds: string[]
        ) =>
            mockUseAccountCollectiblesQuery.mockReturnValue({
                collectibles,
                isPending: false,
                unrefreshedChainIds: new Set(chainIds),
            })

        beforeEach(() => {
            registerEthereumChain()
            registerEthereumAccountsAdapter()
            mockUseSelectedAccount.mockReturnValue(twoChainAccount)
        })

        it('names the failed network on All and keeps the NFTs that loaded', () => {
            failedOn([algorandRow, ethereumRow], 'ethereum')

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.refreshNoticeChainNames).toBe('Ethereum')
            expect(result.current.isLoadFailed).toBe(false)
            expect(result.current.showEmptyState).toBe(false)
            expect(result.current.collectibles).toHaveLength(2)
        })

        it("shows nothing on another network's chip", () => {
            failedOn([algorandRow, ethereumRow], 'ethereum')

            const { result } = renderHook(() => useAccountNfts())
            act(() => result.current.setSelectedChainId('algorand'))

            expect(result.current.refreshNoticeChainNames).toBeUndefined()
            expect(result.current.isLoadFailed).toBe(false)
        })

        it('reads a load error with Retry, never "No NFTs", on the failed network with nothing stored', () => {
            failedOn([algorandRow], 'ethereum')

            const { result } = renderHook(() => useAccountNfts())
            act(() => result.current.setSelectedChainId('ethereum'))

            expect(result.current.isLoadFailed).toBe(true)
            expect(result.current.refreshNoticeChainNames).toBeUndefined()
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.load_error_title',
            )
            expect(result.current.listEmptyBody).toBe(
                'account_details.nfts.load_error_body',
            )
        })

        it('reads the load error, not the welcome empty state, when nothing was ever stored', () => {
            failedOn([], 'ethereum')

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.showEmptyState).toBe(false)
            expect(result.current.isLoadFailed).toBe(true)
        })

        it('reads a search that matches nothing as no match, and keeps the notice', () => {
            failedOn([], 'ethereum')

            const { result } = renderHook(() => useAccountNfts())
            act(() => {
                result.current.setSearchFilter('nothing')
            })

            expect(result.current.isLoadFailed).toBe(false)
            expect(result.current.refreshNoticeChainNames).toBe('Ethereum')
            expect(result.current.listEmptyTitle).toBe(
                'account_details.nfts.nomatch_title',
            )
        })

        it('shows no notice when every network refreshed', () => {
            failedOn([algorandRow, ethereumRow])

            const { result } = renderHook(() => useAccountNfts())

            expect(result.current.refreshNoticeChainNames).toBeUndefined()
            expect(result.current.isLoadFailed).toBe(false)
        })
    })
})
