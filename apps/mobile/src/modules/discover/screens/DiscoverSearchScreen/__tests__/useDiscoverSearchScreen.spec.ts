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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    useAssetSearchAcrossScopesQuery,
    type ScopedAssetSearchResult,
} from '@perawallet/wallet-core-assets'
import type { PeraProject } from '@perawallet/wallet-core-projects'
import { DiscoverEvent, trackEvent } from '@analytics'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCapableChainIds } from '@hooks/useCapableChainIds'
import { useDiscoverDirectory } from '../../../hooks/useDiscoverDirectory'
import { useOpenDapp } from '../../../hooks/useOpenDapp'
import { useDiscoverFavoritesStore } from '../../../store/useDiscoverFavoritesStore'
import { useDiscoverRecentSearchesStore } from '../../../store/useDiscoverRecentSearchesStore'
import { dappFromUrl } from '../../../utils/toDiscoverDapp'
import { useDiscoverSearchScreen } from '../useDiscoverSearchScreen'

vi.mock('@analytics', async () => ({
    ...(await vi.importActual<object>('@analytics')),
    trackEvent: vi.fn(),
}))
vi.mock('@hooks/useAppNavigation', () => ({ useAppNavigation: vi.fn() }))
vi.mock('@hooks/useCapableChainIds', () => ({ useCapableChainIds: vi.fn() }))
vi.mock('../../../hooks/useDiscoverDirectory', () => ({
    useDiscoverDirectory: vi.fn(),
}))
vi.mock('../../../hooks/useOpenDapp', () => ({ useOpenDapp: vi.fn() }))

const navigate = vi.fn()
const goBack = vi.fn()
const openDapp = vi.fn()
const openWebPage = vi.fn()

const uniswap: PeraProject = {
    chains: [],
    name: 'Uniswap',
    url: 'https://app.uniswap.org',
    popularityScore: 3,
}

const usdc: ScopedAssetSearchResult = {
    scope: { chainId: 'algorand', networkId: 'mainnet' },
    asset: {
        assetId: '31566704',
        name: 'USD Coin',
        unitName: 'USDC',
        peraMetadata: {
            logo: 'https://pera.test/usdc.png',
            verificationTier: 'verified',
        },
    },
}

const assetQuery = (
    over: Partial<ReturnType<typeof useAssetSearchAcrossScopesQuery>> = {},
) =>
    vi.mocked(useAssetSearchAcrossScopesQuery).mockReturnValue({
        results: [usdc],
        resultPages: over.resultPages ?? [over.results ?? [usdc]],
        isLoading: false,
        isError: false,
        error: null,
        isUnavailable: false,
        unavailableReasons: [],
        isPaused: false,
        isFetchingNextPage: false,
        hasNextPage: false,
        fetchNextPage: vi.fn(),
        isIncomplete: false,
        ...over,
    })

const mockDirectory = (verified: string[] = []) =>
    vi.mocked(useDiscoverDirectory).mockReturnValue({
        projects: [uniswap],
        verifiedUrls: new Set(verified),
        isLoading: false,
        isError: false,
        isFetching: false,
        refetch: vi.fn(),
    })

const setup = () => renderHook(() => useDiscoverSearchScreen())

const typeQuery = (
    result: { current: ReturnType<typeof useDiscoverSearchScreen> },
    q: string,
) => {
    act(() => {
        result.current.setQuery(q)
    })
}

const expectNoQueryInAnalytics = () => {
    for (const [, payload] of vi.mocked(trackEvent).mock.calls) {
        const serialised = JSON.stringify(payload)
        expect(serialised).not.toContain('q=')
        expect(serialised).not.toContain('?')
        expect(serialised).not.toContain('#')
    }
}

const recents = () => useDiscoverRecentSearchesStore.getState().items

describe('useDiscoverSearchScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useDiscoverFavoritesStore.setState({ favorites: {}, favoriteOrder: [] })
        useDiscoverRecentSearchesStore.setState({ items: [] })
        vi.mocked(useAppNavigation).mockReturnValue({
            navigate,
            goBack,
        } as never)
        vi.mocked(useCapableChainIds).mockReturnValue(['algorand'])
        vi.mocked(useOpenDapp).mockReturnValue({ openDapp, openWebPage })
        mockDirectory()
        assetQuery()
    })

    describe('typedUrl', () => {
        it.each([
            'uni',
            'uniswap',
            'hello world',
            'javascript:alert(1)',
            'http://evil',
            'http://evil.com',
        ])('is null for %j', q => {
            const { result } = setup()
            typeQuery(result, q)
            expect(result.current.typedUrl).toBeNull()
        })

        it('is the https url for a domain', () => {
            const { result } = setup()
            typeQuery(result, 'uniswap.org')
            expect(result.current.typedUrl).toBe('https://uniswap.org')
        })
    })

    describe('submit', () => {
        it('opens DuckDuckGo for plain text and records that url as the recent', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            act(() => result.current.submit())
            expect(openWebPage).toHaveBeenCalledWith(
                'https://duckduckgo.com/?q=uni',
            )
            expect(recents()[0]).toEqual({
                kind: 'url',
                url: 'https://duckduckgo.com/?q=uni',
            })
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    dapp_url: 'https://duckduckgo.com/',
                },
            )
            expectNoQueryInAnalytics()
        })

        it('opens DuckDuckGo with the encoded text for javascript:alert(1)', () => {
            const { result } = setup()
            typeQuery(result, 'javascript:alert(1)')
            act(() => result.current.submit())
            expect(openWebPage).toHaveBeenCalledWith(
                `https://duckduckgo.com/?q=${encodeURIComponent('javascript:alert(1)')}`,
            )
            expect(openDapp).not.toHaveBeenCalled()
            expect(recents()[0]).toEqual({
                kind: 'url',
                url: `https://duckduckgo.com/?q=${encodeURIComponent('javascript:alert(1)')}`,
            })
        })

        it('keeps the typed text out of analytics for a web search', () => {
            const { result } = setup()
            typeQuery(result, 'secret words')
            act(() => result.current.submit())
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    dapp_url: 'https://duckduckgo.com/',
                },
            )
            expectNoQueryInAnalytics()
        })

        it('strips the query and hash from a typed url sent to analytics', () => {
            const { result } = setup()
            typeQuery(result, 'uniswap.org/swap?token=secret#frag')
            act(() => result.current.submit())
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    dapp_name: 'uniswap.org',
                    dapp_url: 'https://uniswap.org/swap',
                },
            )
            expectNoQueryInAnalytics()
        })

        it('opens http://evil.com on DuckDuckGo, never as a typed url', () => {
            const { result } = setup()
            typeQuery(result, 'http://evil.com')
            act(() => result.current.submit())
            expect(openDapp).not.toHaveBeenCalled()
            expect(openWebPage).toHaveBeenCalledWith(
                `https://duckduckgo.com/?q=${encodeURIComponent('http://evil.com')}`,
            )
        })

        it('opens a typed domain as a dapp with the favorite hook', () => {
            const { result } = setup()
            typeQuery(result, 'uniswap.org')
            act(() => result.current.submit())
            expect(openDapp).toHaveBeenCalledWith(
                dappFromUrl('https://uniswap.org'),
                null,
                'typed',
            )
            expect(recents()[0]).toEqual({
                kind: 'url',
                url: 'https://uniswap.org',
            })
        })

        it('does nothing for a blank query', () => {
            const { result } = setup()
            typeQuery(result, '   ')
            act(() => result.current.submit())
            expect(openDapp).not.toHaveBeenCalled()
            expect(openWebPage).not.toHaveBeenCalled()
            expect(recents()).toEqual([])
        })
    })

    describe('asset search arguments', () => {
        it('does not change the asset query when the chip changes', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            const callsFor = () =>
                vi.mocked(useAssetSearchAcrossScopesQuery).mock.calls.at(-1)
            const before = callsFor()
            expect(before?.[0]).toBe('uni')
            expect(before?.[2]).toEqual({ enabled: true })
            act(() => result.current.setFilter('markets'))
            expect(callsFor()?.[0]).toBe('uni')
            expect(callsFor()?.[1]).toEqual(before?.[1])
            expect(callsFor()?.[2]).toEqual({ enabled: true })
            act(() => result.current.setFilter('dapps'))
            expect(callsFor()?.[2]).toEqual({ enabled: true })
        })

        it('is disabled for a blank query', () => {
            setup()
            expect(
                vi
                    .mocked(useAssetSearchAcrossScopesQuery)
                    .mock.calls.at(-1)?.[2],
            ).toEqual({ enabled: false })
        })
    })

    describe('filtering', () => {
        it('lists dapps and assets under All', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            expect(result.current.dappResults.map(d => d.name)).toEqual([
                'Uniswap',
            ])
            expect(result.current.assetResults).toEqual([usdc])
            expect(result.current.isWebSearchRowVisible).toBe(true)
        })

        it('has no dapps on Markets and no assets on dApps', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            act(() => result.current.setFilter('markets'))
            expect(result.current.dappResults).toEqual([])
            expect(result.current.assetResults).toEqual([usdc])
            expect(result.current.isWebSearchRowVisible).toBe(false)
            act(() => result.current.setFilter('dapps'))
            expect(result.current.dappResults).toHaveLength(1)
            expect(result.current.assetResults).toEqual([])
        })

        it('ranks the verified token first, and keeps NFTs and names out of Markets', () => {
            const nft: ScopedAssetSearchResult = {
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: {
                    assetId: '236205803',
                    name: 'Uniswap#0',
                    peraMetadata: {
                        verificationTier: 'unverified',
                        type: 'collectible',
                    },
                },
            }
            const lookalike: ScopedAssetSearchResult = {
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: {
                    assetId: '236320538',
                    name: 'Uniswap#0 Collection',
                    peraMetadata: { verificationTier: 'unverified' },
                },
            }
            const uni: ScopedAssetSearchResult = {
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
                asset: {
                    assetId: '0xuni',
                    name: 'Uniswap',
                    unitName: 'UNI',
                    peraMetadata: { verificationTier: 'verified' },
                },
            }
            // As the search answers: Algorand's page, then Ethereum's.
            assetQuery({ results: [nft, lookalike, uni] })
            const { result } = setup()
            typeQuery(result, 'uniswap')
            act(() => result.current.showUnvetted())

            expect(result.current.assetResults).toEqual([uni, lookalike, nft])

            act(() => result.current.setFilter('markets'))

            expect(result.current.assetResults).toEqual([uni, lookalike])
        })

        it('leaves out unverified assets that only resemble the query', () => {
            const noise: ScopedAssetSearchResult = {
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: {
                    assetId: '84958523',
                    name: '84958523;CAAVERO',
                    peraMetadata: { verificationTier: 'unverified' },
                },
            }
            const aave: ScopedAssetSearchResult = {
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
                asset: {
                    assetId: '0xaave',
                    name: 'Aave',
                    unitName: 'AAVE',
                    peraMetadata: { verificationTier: 'verified' },
                },
            }
            assetQuery({ results: [noise, aave] })
            const { result } = setup()
            typeQuery(result, 'aave')

            expect(result.current.assetResults).toEqual([aave])
        })

        describe('more than one page', () => {
            const token = (
                assetId: string,
                name: string,
                tier: 'verified' | 'unverified' | 'suspicious',
            ): ScopedAssetSearchResult => ({
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
                asset: {
                    assetId,
                    name,
                    peraMetadata: { verificationTier: tier },
                },
            })
            const lookalike = token('0x1', 'Aave Clone', 'unverified')
            const aave = token('0x2', 'Aave', 'verified')
            const noise = token('0x3', 'Saavedra', 'unverified')

            it('lists a later page below the rows already read', () => {
                const later = token('0x4', 'Aave Token', 'unverified')
                assetQuery({ resultPages: [[lookalike], [later]] })
                const { result } = setup()
                typeQuery(result, 'aave')

                expect(result.current.assetResults).toEqual([lookalike, later])
            })

            it('loads the next page when the list reaches its end', () => {
                const fetchNextPage = vi.fn()
                assetQuery({ hasNextPage: true, fetchNextPage })
                const { result } = setup()
                typeQuery(result, 'usdc')

                act(() => result.current.loadMoreAssets())

                expect(fetchNextPage).toHaveBeenCalledTimes(1)
            })

            it('loads nothing more under dApps, or while a page is on its way', () => {
                const fetchNextPage = vi.fn()
                assetQuery({
                    hasNextPage: true,
                    isFetchingNextPage: true,
                    fetchNextPage,
                })
                const { result } = setup()
                typeQuery(result, 'usdc')
                act(() => result.current.loadMoreAssets())
                expect(result.current.isLoadingMoreAssets).toBe(true)

                assetQuery({ hasNextPage: true, fetchNextPage })
                act(() => result.current.setFilter('dapps'))
                act(() => result.current.loadMoreAssets())

                expect(fetchNextPage).not.toHaveBeenCalled()
            })

            it('reads on when a page shows no row, and keeps loading meanwhile', () => {
                const fetchNextPage = vi.fn()
                assetQuery({
                    resultPages: [[noise]],
                    hasNextPage: true,
                    fetchNextPage,
                })
                const { result, rerender } = setup()
                typeQuery(result, 'aave')
                expect(fetchNextPage).toHaveBeenCalledTimes(1)

                assetQuery({
                    resultPages: [[noise]],
                    hasNextPage: true,
                    isFetchingNextPage: true,
                    fetchNextPage,
                })
                rerender()

                expect(result.current.isLoadingAssets).toBe(true)
                expect(result.current.isLoadingMoreAssets).toBe(false)
            })

            it('keeps the fold decided by the first page when a later page brings a verified row', () => {
                assetQuery({ resultPages: [[lookalike]], hasNextPage: true })
                const { result, rerender } = setup()
                typeQuery(result, 'aave')
                expect(result.current.assetResults).toEqual([lookalike])

                assetQuery({ resultPages: [[lookalike], [aave]] })
                rerender()

                expect(result.current.assetResults).toEqual([lookalike, aave])
                expect(result.current.hiddenUnvettedResults).toEqual([])
            })

            it('decides the fold again for a new query', () => {
                assetQuery({ resultPages: [[lookalike]] })
                const { result, rerender } = setup()
                typeQuery(result, 'aave')
                expect(result.current.hiddenUnvettedResults).toEqual([])

                assetQuery({ resultPages: [[aave, lookalike]] })
                rerender()
                typeQuery(result, 'aav')

                expect(result.current.hiddenUnvettedResults).toEqual([
                    lookalike,
                ])
            })

            it('reads nothing on when a verified dApp answers and every asset is held back', () => {
                mockDirectory(['https://app.uniswap.org'])
                const clone = token('0x7', 'Uniswap Clone', 'unverified')
                const fetchNextPage = vi.fn()
                assetQuery({
                    resultPages: [[clone]],
                    hasNextPage: true,
                    isFetchingNextPage: false,
                    fetchNextPage,
                })
                const { result } = setup()
                typeQuery(result, 'uniswap')

                expect(result.current.hiddenUnvettedResults).toEqual([clone])
                expect(fetchNextPage).not.toHaveBeenCalled()
                expect(result.current.isLoadingAssets).toBe(false)
            })

            it('decides the fold again when the chip changes', () => {
                mockDirectory(['https://app.uniswap.org'])
                const clone = token('0x9', 'Uniswap Clone', 'unverified')
                assetQuery({ resultPages: [[clone]] })
                const { result } = setup()
                typeQuery(result, 'uniswap')
                expect(result.current.hiddenUnvettedResults).toEqual([clone])

                act(() => result.current.setFilter('markets'))
                expect(result.current.assetResults).toEqual([clone])
                expect(result.current.hiddenUnvettedResults).toEqual([])

                act(() => result.current.setFilter('all'))
                expect(result.current.hiddenUnvettedResults).toEqual([clone])
            })

            it('holds back suspicious assets with the unverified ones', () => {
                const suspicious = token('0x8', 'Aave Airdrop', 'suspicious')
                assetQuery({ resultPages: [[aave, suspicious]] })
                const { result } = setup()
                typeQuery(result, 'aave')

                expect(result.current.hiddenUnvettedResults).toEqual([
                    suspicious,
                ])
            })

            it('folds unverified results away while a verified one answers the query', () => {
                assetQuery({ resultPages: [[aave, lookalike]] })
                const { result } = setup()
                typeQuery(result, 'aave')

                expect(result.current.assetResults).toEqual([aave])
                expect(result.current.hiddenUnvettedResults).toEqual([
                    lookalike,
                ])
            })

            it('brings them back in place when asked, until the query changes', () => {
                assetQuery({ resultPages: [[lookalike, aave]] })
                const { result } = setup()
                typeQuery(result, 'aave')

                act(() => result.current.showUnvetted())

                expect(result.current.assetResults).toEqual([aave, lookalike])
                expect(result.current.hiddenUnvettedResults).toEqual([])

                typeQuery(result, 'aav')
                expect(result.current.hiddenUnvettedResults).toEqual([
                    lookalike,
                ])
            })

            it('keeps unverified results listed when nothing verified matches', () => {
                assetQuery({ resultPages: [[lookalike]] })
                const { result } = setup()
                typeQuery(result, 'aave')

                expect(result.current.assetResults).toEqual([lookalike])
                expect(result.current.hiddenUnvettedResults).toEqual([])
            })

            it('folds them away under a verified dApp too', () => {
                mockDirectory(['https://app.uniswap.org'])
                const clone = token('0x5', 'Uniswap Clone', 'unverified')
                assetQuery({ resultPages: [[clone]] })
                const { result } = setup()
                typeQuery(result, 'uniswap')

                expect(result.current.assetResults).toEqual([])
                expect(result.current.hiddenUnvettedResults).toEqual([clone])
            })

            // A page on its way, then settled with the list no longer: what a
            // failed request, or a page of dropped rows, looks like from here.
            const settleAPage = (
                rerender: () => void,
                state: Parameters<typeof assetQuery>[0],
            ) => {
                assetQuery({ ...state, isFetchingNextPage: true })
                rerender()
                assetQuery(state)
                rerender()
            }

            it('gives up reading on when three requests in a row add no row', () => {
                const fetchNextPage = vi.fn()
                const state = {
                    resultPages: [[noise]],
                    hasNextPage: true,
                    fetchNextPage,
                }
                assetQuery(state)
                const { result, rerender } = setup()
                typeQuery(result, 'aave')

                for (let i = 0; i < 6; i += 1) settleAPage(rerender, state)

                expect(fetchNextPage).toHaveBeenCalledTimes(3)
                expect(result.current.assetResults).toEqual([])
            })

            it('gives up at the list end too when it keeps adding no row', () => {
                const fetchNextPage = vi.fn()
                const state = {
                    resultPages: [[aave]],
                    hasNextPage: true,
                    fetchNextPage,
                }
                assetQuery(state)
                const { result, rerender } = setup()
                typeQuery(result, 'aave')

                for (let i = 0; i < 6; i += 1) {
                    act(() => result.current.loadMoreAssets())
                    settleAPage(rerender, state)
                }

                expect(fetchNextPage).toHaveBeenCalledTimes(3)
            })

            it('pages on again once a page adds a row', () => {
                const fetchNextPage = vi.fn()
                const stuck = {
                    resultPages: [[aave]],
                    hasNextPage: true,
                    fetchNextPage,
                }
                assetQuery(stuck)
                const { result, rerender } = setup()
                typeQuery(result, 'aave')
                for (let i = 0; i < 3; i += 1) {
                    act(() => result.current.loadMoreAssets())
                    settleAPage(rerender, stuck)
                }

                const more = token('0x6', 'Aave Token', 'verified')
                assetQuery({ ...stuck, resultPages: [[aave], [more]] })
                rerender()
                act(() => result.current.loadMoreAssets())

                expect(fetchNextPage).toHaveBeenCalledTimes(4)
            })

            it('counts pages of only held-back rows as adding none, until they are shown', () => {
                const fetchNextPage = vi.fn()
                const folded = {
                    resultPages: [[aave], [lookalike]],
                    hasNextPage: true,
                    fetchNextPage,
                }
                assetQuery(folded)
                const { result, rerender } = setup()
                typeQuery(result, 'aave')
                for (let i = 0; i < 5; i += 1) {
                    act(() => result.current.loadMoreAssets())
                    settleAPage(rerender, folded)
                }
                expect(fetchNextPage).toHaveBeenCalledTimes(3)

                act(() => result.current.showUnvetted())
                act(() => result.current.loadMoreAssets())

                expect(fetchNextPage).toHaveBeenCalledTimes(4)
            })

            it('reads on under Markets when a page holds only collectibles', () => {
                const nft: ScopedAssetSearchResult = {
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                    asset: {
                        assetId: '7',
                        name: 'Aave Reaper',
                        peraMetadata: {
                            verificationTier: 'unverified',
                            type: 'collectible',
                        },
                    },
                }
                const fetchNextPage = vi.fn()
                assetQuery({
                    resultPages: [[nft]],
                    hasNextPage: true,
                    fetchNextPage,
                })
                const { result } = setup()
                typeQuery(result, 'aave')
                expect(fetchNextPage).not.toHaveBeenCalled()

                act(() => result.current.setFilter('markets'))

                expect(fetchNextPage).toHaveBeenCalledTimes(1)
            })

            it('reads nothing on under dApps', () => {
                const fetchNextPage = vi.fn()
                assetQuery({
                    resultPages: [[noise]],
                    hasNextPage: true,
                    fetchNextPage,
                })
                const { result } = setup()
                act(() => result.current.setFilter('dapps'))
                typeQuery(result, 'aave')

                expect(fetchNextPage).not.toHaveBeenCalled()
            })

            it('says results may be missing when a later page fails', () => {
                assetQuery({ resultPages: [[aave]], isError: true })
                const { result } = setup()
                typeQuery(result, 'aave')

                expect(result.current.isAssetSearchIncomplete).toBe(true)
            })
        })

        it('drops the dapp row for the typed domain on All, keeping it on dApps', () => {
            const { result } = setup()
            typeQuery(result, 'app.uniswap.org')
            expect(result.current.typedUrl).toBe('https://app.uniswap.org')
            expect(result.current.dappResults).toEqual([])
            act(() => result.current.setFilter('dapps'))
            expect(result.current.dappResults).toHaveLength(1)
        })

        it('offers three chips', () => {
            const { result } = setup()
            expect(result.current.filterOptions.map(o => o.value)).toEqual([
                'all',
                'markets',
                'dapps',
            ])
        })
    })

    describe('asset search state', () => {
        it('reports an incomplete search', () => {
            assetQuery({ isIncomplete: true })
            const { result } = setup()
            expect(result.current.isAssetSearchIncomplete).toBe(true)
            expect(result.current.isAssetSearchUnavailable).toBe(false)
        })

        it('reports an unavailable search', () => {
            assetQuery({ results: [], isUnavailable: true })
            const { result } = setup()
            expect(result.current.isAssetSearchIncomplete).toBe(false)
            expect(result.current.isAssetSearchUnavailable).toBe(true)
        })

        it('reports loading', () => {
            assetQuery({ results: [], isLoading: true })
            const { result } = setup()
            expect(result.current.isLoadingAssets).toBe(true)
        })
    })

    describe('verification and chains', () => {
        it('joins verification by normalised url', () => {
            mockDirectory(['https://app.uniswap.org'])
            const { result } = setup()
            expect(result.current.isVerified('https://App.Uniswap.org/')).toBe(
                true,
            )
            expect(result.current.isVerified('https://uniswap.org')).toBe(false)
        })

        it('shows chains only with more than one discover chain', () => {
            expect(setup().result.current.showChains).toBe(false)
            vi.mocked(useCapableChainIds).mockReturnValue([
                'algorand',
                'ethereum',
            ])
            expect(setup().result.current.showChains).toBe(true)
        })
    })

    describe('opening results', () => {
        it('opens a dapp, records it and tracks the tap', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            const dapp = result.current.dappResults[0]!
            act(() => result.current.openDapp(dapp))
            expect(openDapp).toHaveBeenCalledWith(dapp, null, 'search')
            expect(recents()[0]).toEqual({ kind: 'dapp', dapp })
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    dapp_name: 'Uniswap',
                    dapp_url: 'https://app.uniswap.org',
                },
            )
        })

        it('opens an asset on its details and records an asset recent', () => {
            const { result } = setup()
            act(() => result.current.openAsset(usdc))
            expect(navigate).toHaveBeenCalledWith('TabBar', {
                screen: 'Home',
                params: {
                    screen: 'AssetDetails',
                    params: { assetId: '31566704', chainId: 'algorand' },
                },
            })
            expect(recents()[0]).toEqual({
                kind: 'asset',
                ref: { chainId: 'algorand', assetId: '31566704' },
                networkId: 'mainnet',
                name: 'USD Coin',
                unitName: 'USDC',
                logo: 'https://pera.test/usdc.png',
            })
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    asset_id: '31566704',
                    chain_id: 'algorand',
                },
            )
        })

        it('reopens a searched domain as a dapp, keeping the star, and a DuckDuckGo search as a plain page', () => {
            const { result } = setup()
            act(() =>
                result.current.openRecent({
                    kind: 'url',
                    url: 'https://uniswap.org',
                }),
            )
            expect(openDapp).toHaveBeenCalledWith(
                dappFromUrl('https://uniswap.org'),
                null,
                'typed',
            )
            expect(openWebPage).not.toHaveBeenCalled()
            act(() =>
                result.current.openRecent({
                    kind: 'url',
                    url: 'https://duckduckgo.com/?q=uniswap.org',
                }),
            )
            expect(openWebPage).toHaveBeenCalledWith(
                'https://duckduckgo.com/?q=uniswap.org',
            )
            expect(openDapp).toHaveBeenCalledTimes(1)
            expect(trackEvent).toHaveBeenLastCalledWith(
                DiscoverEvent.SearchResultTap,
                { dapp_url: 'https://duckduckgo.com/' },
            )
            expectNoQueryInAnalytics()
        })

        it('strips the query from a reopened typed-url recent in analytics', () => {
            const { result } = setup()
            act(() =>
                result.current.openRecent({
                    kind: 'url',
                    url: 'https://uniswap.org/swap?token=secret',
                }),
            )
            expect(trackEvent).toHaveBeenCalledWith(
                DiscoverEvent.SearchResultTap,
                {
                    dapp_name: 'uniswap.org',
                    dapp_url: 'https://uniswap.org/swap',
                },
            )
            expectNoQueryInAnalytics()
        })

        it('reopens each kind of recent', () => {
            const { result } = setup()
            act(() =>
                result.current.openRecent({
                    kind: 'url',
                    url: 'https://duckduckgo.com/?q=a',
                }),
            )
            expect(openWebPage).toHaveBeenCalledWith(
                'https://duckduckgo.com/?q=a',
            )
            const dapp = dappFromUrl('https://a.io')!
            act(() => result.current.openRecent({ kind: 'dapp', dapp }))
            expect(openDapp).toHaveBeenCalledWith(dapp, null, 'search')
            act(() =>
                result.current.openRecent({
                    kind: 'asset',
                    ref: { chainId: 'algorand', assetId: '1' },
                    networkId: 'mainnet',
                    name: 'X',
                    unitName: 'X',
                    logo: null,
                }),
            )
            expect(navigate).toHaveBeenCalledWith('TabBar', {
                screen: 'Home',
                params: {
                    screen: 'AssetDetails',
                    params: { assetId: '1', chainId: 'algorand' },
                },
            })
            expect(trackEvent).toHaveBeenCalledTimes(3)
        })
    })

    describe('asset recents per network', () => {
        const assetRecent = (networkId: 'mainnet' | 'testnet') =>
            ({
                kind: 'asset',
                ref: { chainId: 'algorand', assetId: '1' },
                networkId,
                name: 'X',
                unitName: 'X',
                logo: null,
            }) as const

        it('shows an asset recent from the selected network only', () => {
            useDiscoverRecentSearchesStore.setState({
                items: [assetRecent('testnet'), assetRecent('mainnet')],
            })
            const { result } = setup()
            expect(result.current.recents).toEqual([assetRecent('mainnet')])
        })

        it('hides an asset recent whose chain no longer has asset search', () => {
            useDiscoverRecentSearchesStore.setState({
                items: [assetRecent('mainnet')],
            })
            vi.mocked(useCapableChainIds).mockReturnValue([])
            const { result } = setup()
            expect(result.current.recents).toEqual([])
        })
    })

    describe('directory error', () => {
        it('reports dapp search unavailable when the directory failed with no cache', () => {
            vi.mocked(useDiscoverDirectory).mockReturnValue({
                projects: [],
                verifiedUrls: new Set(),
                isLoading: false,
                isError: true,
                isFetching: false,
                refetch: vi.fn(),
            })
            expect(setup().result.current.isDappSearchUnavailable).toBe(true)
        })

        it('keeps searching a cached list when a refetch failed', () => {
            vi.mocked(useDiscoverDirectory).mockReturnValue({
                projects: [uniswap],
                verifiedUrls: new Set(),
                isLoading: false,
                isError: true,
                isFetching: false,
                refetch: vi.fn(),
            })
            expect(setup().result.current.isDappSearchUnavailable).toBe(false)
        })
    })

    describe('favorites and recents', () => {
        it('stores the typed url favorite under its host name', () => {
            const { result } = setup()
            typeQuery(result, 'uniswap.org')
            act(() => result.current.toggleTypedUrlFavorite())
            const favorite =
                useDiscoverFavoritesStore.getState().favorites[
                    'https://uniswap.org'
                ]
            expect(favorite?.name).toBe('uniswap.org')
            expect(result.current.isFavorite('https://uniswap.org')).toBe(true)
        })

        it('toggles a dapp favorite', () => {
            const { result } = setup()
            typeQuery(result, 'uni')
            const dapp = result.current.dappResults[0]!
            act(() => result.current.toggleFavorite(dapp))
            expect(result.current.isFavorite(dapp.url)).toBe(true)
            act(() => result.current.toggleFavorite(dapp))
            expect(result.current.isFavorite(dapp.url)).toBe(false)
        })

        it('removes one recent and clears all', () => {
            const { result } = setup()
            act(() => result.current.openAsset(usdc))
            act(() =>
                result.current.openRecent({ kind: 'url', url: 'https://a.io' }),
            )
            expect(result.current.recents).toHaveLength(2)
            act(() => result.current.removeRecent('url:https://a.io'))
            expect(result.current.recents).toHaveLength(1)
            act(() => result.current.clearRecents())
            expect(result.current.recents).toEqual([])
        })

        it('cancel goes back', () => {
            const { result } = setup()
            act(() => result.current.cancel())
            expect(goBack).toHaveBeenCalled()
        })
    })

    it('scrolls the list back to the top when the query or the chip changes', () => {
        const scrollToOffset = vi.fn()
        const { result } = setup()
        result.current.listRef.current = { scrollToOffset } as never

        act(() => result.current.setQuery('uni'))
        act(() => result.current.setFilter('dapps'))

        expect(scrollToOffset).toHaveBeenCalledTimes(2)
        expect(scrollToOffset).toHaveBeenLastCalledWith({
            offset: 0,
            animated: false,
        })
    })
})
