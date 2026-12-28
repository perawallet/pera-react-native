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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { clearEntryPoint, setEntryPoint } from '@perawallet/wallet-core-device'
import { useSwapScreen } from '../useSwapScreen'

type Account = { id: string }

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const OTHER_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const

const {
    routeParams,
    mockFunnel,
    focus,
    mockSetFromAsset,
    mockSetToAsset,
    mockSetSourceChainId,
    mockSetParams,
    blurListener,
    mockRequestBottomSheet,
    mockPushWebView,
    mockMarkIntroductionSeen,
    mockSeedSwapRouteAssets,
    state,
} = vi.hoisted(() => ({
    routeParams: { current: undefined as Record<string, unknown> | undefined },
    mockFunnel: { open: vi.fn(), leave: vi.fn() },
    focus: { effect: undefined as (() => () => void) | undefined },
    mockSetFromAsset: vi.fn(),
    mockSetToAsset: vi.fn(),
    mockSetSourceChainId: vi.fn(),
    mockSetParams: vi.fn(),
    blurListener: { current: undefined as (() => void) | undefined },
    mockRequestBottomSheet: vi.fn(),
    mockPushWebView: vi.fn(),
    mockMarkIntroductionSeen: vi.fn(),
    mockSeedSwapRouteAssets: vi.fn(),
    state: {
        swapAccount: null as Account | null,
        swapChainAccounts: new Set<string>(),
        sourceChainId: null as string | null,
        pairAccountId: null as string | null,
        swapScope: null as { chainId: string; networkId: string } | null,
        isIntroductionSeen: false,
    },
}))

const navigation = vi.hoisted(() => ({
    setParams: mockSetParams,
    addListener: (_event: 'blur', listener: () => void) => {
        blurListener.current = listener
        return () => {
            blurListener.current = undefined
        }
    },
}))

vi.mock('@react-navigation/native', () => ({
    useRoute: () => ({ params: routeParams.current }),
    useNavigation: () => navigation,
    useFocusEffect: (effect: () => () => void) => {
        focus.effect = effect
    },
}))

vi.mock('@perawallet/wallet-core-swaps', () => ({
    swapFunnel: mockFunnel,
    useSwapsStore: (
        selector: (store: {
            setFromAsset: typeof mockSetFromAsset
            setToAsset: typeof mockSetToAsset
            sourceChainId: string | null
            setSourceChainId: typeof mockSetSourceChainId
            pairAccountId: string | null
        }) => unknown,
    ) =>
        selector({
            setFromAsset: mockSetFromAsset,
            setToAsset: mockSetToAsset,
            sourceChainId: state.sourceChainId,
            setSourceChainId: mockSetSourceChainId,
            pairAccountId: state.pairAccountId,
        }),
    useSwapSourceScope: (account: Account | null) =>
        account && state.swapChainAccounts.has(account.id)
            ? (state.swapScope ?? SCOPE)
            : null,
    useSwapAccount: () => state.swapAccount,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    nativeAssetFor: () => ({ assetId: '0' }),
    getKnownAssetId: () => '31566704',
}))

vi.mock('../useSeedSwapRouteAssets', () => ({
    useSeedSwapRouteAssets: mockSeedSwapRouteAssets,
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mockRequestBottomSheet }),
}))

vi.mock('@modules/webview', () => ({
    useWebView: () => ({ pushWebView: mockPushWebView }),
}))

vi.mock('@hooks/usePreferenceFlag', () => ({
    usePreferenceFlag: () => ({
        isSet: state.isIntroductionSeen,
        set: mockMarkIntroductionSeen,
    }),
}))

vi.mock('@modules/swap/components', () => ({
    SwapIntroductionContent: () => null,
}))

describe('useSwapScreen', () => {
    beforeEach(() => {
        routeParams.current = undefined
        vi.clearAllMocks()
        state.swapAccount = { id: 'acc-1' }
        state.swapChainAccounts = new Set(['acc-1', 'acc-2'])
        state.isIntroductionSeen = false
        state.sourceChainId = null
        state.pairAccountId = null
        state.swapScope = null
        mockSetSourceChainId.mockImplementation((chainId: string) => {
            state.sourceChainId = chainId
        })
        mockRequestBottomSheet.mockResolvedValue(undefined)
    })

    it('opens a visit on focus with what opened it, and ends it on blur', () => {
        clearEntryPoint()
        renderHook(() => useSwapScreen())

        const blurFirst = focus.effect?.()
        expect(mockFunnel.open).toHaveBeenLastCalledWith('unknown', 'algorand')
        blurFirst?.()
        expect(mockFunnel.leave).toHaveBeenCalledTimes(1)

        setEntryPoint('swap', 'home')
        focus.effect?.()?.()
        expect(mockFunnel.open).toHaveBeenLastCalledWith('home', 'algorand')

        // Back from a screen Swap opened itself: nothing new was recorded.
        focus.effect?.()
        expect(mockFunnel.open).toHaveBeenLastCalledWith('home', 'algorand')
    })

    it('does not credit a link opened on Swap itself to a later visit', () => {
        clearEntryPoint()
        renderHook(() => useSwapScreen())
        const blur = focus.effect?.()

        setEntryPoint('swap', 'deeplink')
        blur?.()
        focus.effect?.()

        expect(mockFunnel.open).toHaveBeenLastCalledWith('unknown', 'algorand')
    })

    it('opens the visit on the chain the route asks for', () => {
        routeParams.current = {
            assetIn: { chainId: 'ethereum', assetId: 'native' },
        }
        renderHook(() => useSwapScreen())
        focus.effect?.()

        expect(mockFunnel.open).toHaveBeenLastCalledWith(
            expect.anything(),
            'ethereum',
        )
    })

    it("swaps on the swap account's chain scope", () => {
        const { result } = renderHook(() => useSwapScreen())

        expect(result.current.scope).toEqual(SCOPE)
    })

    it('pins the source chain to the route asset, before seeding the pair', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'algorand', assetId: '31566704' },
        }

        const { rerender } = renderHook(() => useSwapScreen())

        expect(mockSetSourceChainId).toHaveBeenCalledWith('algorand')
        expect(mockSetFromAsset).not.toHaveBeenCalled()

        rerender()

        expect(mockSetFromAsset).toHaveBeenCalledWith('123')
        expect(mockSetToAsset).toHaveBeenCalledWith('31566704')
    })

    describe('once a pick moves the swap off the route chain', () => {
        beforeEach(() => {
            routeParams.current = {
                assetIn: { chainId: 'algorand', assetId: '123' },
                assetOut: { chainId: 'algorand', assetId: '31566704' },
                payAmount: '5',
            }
            mockSetParams.mockImplementation(() => {
                routeParams.current = undefined
            })
        })

        it('spends the route', () => {
            const { rerender } = renderHook(() => useSwapScreen())
            rerender()

            state.sourceChainId = 'ethereum'
            rerender()

            expect(mockSetParams).toHaveBeenCalledWith({
                assetIn: undefined,
                assetOut: undefined,
                receive: undefined,
                payAmount: undefined,
            })
        })

        it('leaves a later pick back on the route chain alone', () => {
            const { rerender } = renderHook(() => useSwapScreen())
            rerender()
            state.sourceChainId = 'ethereum'
            rerender()
            rerender()
            mockSetFromAsset.mockClear()
            mockSetToAsset.mockClear()

            state.sourceChainId = 'algorand'
            rerender()

            expect(mockSetFromAsset).not.toHaveBeenCalled()
            expect(mockSetToAsset).not.toHaveBeenCalled()
        })
    })

    it('opens an output-only link again after the tab was left', () => {
        const link = { assetOut: { chainId: 'algorand', assetId: '777' } }
        mockSetParams.mockImplementation(params => {
            routeParams.current = params
        })
        routeParams.current = link
        const { rerender } = renderHook(() => useSwapScreen())
        expect(mockSetToAsset).toHaveBeenCalledWith('777')

        blurListener.current?.()
        rerender()
        mockSetToAsset.mockClear()
        routeParams.current = link
        rerender()

        expect(mockSetToAsset).toHaveBeenCalledWith('777')
    })

    it('keeps the route while pinning its chain', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
        }
        const { rerender } = renderHook(() => useSwapScreen())

        rerender()

        expect(mockSetParams).not.toHaveBeenCalled()
    })

    it('clears the pair when an account switch moves the swap chain', () => {
        const { rerender } = renderHook(() => useSwapScreen())

        state.swapScope = OTHER_SCOPE
        rerender()

        expect(mockSetSourceChainId).toHaveBeenCalledWith(null)
    })

    it('keeps a pair picked together with the account it switches to, even across chains', () => {
        const { rerender } = renderHook(() => useSwapScreen())

        state.pairAccountId = 'acc-2'
        state.swapAccount = { id: 'acc-2' }
        state.swapScope = OTHER_SCOPE
        rerender()

        expect(mockSetSourceChainId).not.toHaveBeenCalled()
    })

    it('leaves the pair to the store when the source chain moved', () => {
        const { rerender } = renderHook(() => useSwapScreen())

        state.sourceChainId = 'ethereum'
        state.swapScope = OTHER_SCOPE
        rerender()

        expect(mockSetSourceChainId).not.toHaveBeenCalled()
    })

    it('leaves the pair alone when the first scope resolves', () => {
        state.swapAccount = null
        const { rerender } = renderHook(() => useSwapScreen())

        state.swapAccount = { id: 'acc-1' }
        rerender()

        expect(mockSetSourceChainId).not.toHaveBeenCalled()
    })

    it('leaves the source chain alone for an ordinary visit', () => {
        renderHook(() => useSwapScreen())

        expect(mockSetSourceChainId).not.toHaveBeenCalled()
    })

    it('has no scope when the swap account is on no swap chain', () => {
        state.swapAccount = { id: 'eth-only' }

        const { result } = renderHook(() => useSwapScreen())

        expect(result.current.scope).toBeNull()
        expect(mockSetFromAsset).not.toHaveBeenCalled()
    })

    it('hands a resumed amount to the form, tied to the route pay asset', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'algorand', assetId: '31566704' },
            payAmount: '2.5',
        }

        const { result, rerender } = renderHook(() => useSwapScreen())

        expect(result.current.initialPayAmount).toEqual({
            chainId: 'algorand',
            assetId: '123',
            amount: new Decimal('2.5'),
        })

        rerender()

        expect(mockSetFromAsset).toHaveBeenCalledWith('123')
    })

    it("ties a resumed amount to the route's chain, not the one still in scope", () => {
        routeParams.current = {
            assetIn: { chainId: 'ethereum', assetId: 'native' },
            assetOut: { chainId: 'ethereum', assetId: '0xUSDC' },
            payAmount: '2.5',
        }

        const { result } = renderHook(() => useSwapScreen())

        expect(result.current.initialPayAmount).toEqual({
            chainId: 'ethereum',
            assetId: 'native',
            amount: new Decimal('2.5'),
        })
    })

    describe('a resumed cross-chain swap', () => {
        const RECEIVE_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' }

        beforeEach(() => {
            routeParams.current = {
                assetIn: { chainId: 'algorand', assetId: '123' },
                receive: {
                    scope: RECEIVE_SCOPE,
                    assetId: 'native',
                },
                payAmount: '2.5',
            }
        })

        it('seeds the pair on both chains once the source chain is pinned', () => {
            const { rerender } = renderHook(() => useSwapScreen())

            expect(mockSetSourceChainId).toHaveBeenCalledWith('algorand')
            expect(mockSetToAsset).not.toHaveBeenCalled()
            rerender()

            expect(mockSetFromAsset).toHaveBeenCalledWith('123')
            expect(mockSetToAsset).toHaveBeenCalledOnce()
            expect(mockSetToAsset).toHaveBeenCalledWith('native', RECEIVE_SCOPE)
        })

        it('looks the receive asset up on its own chain', () => {
            const { rerender } = renderHook(() => useSwapScreen())
            rerender()

            expect(mockSeedSwapRouteAssets).toHaveBeenLastCalledWith({
                assetInId: '123',
                assetOutId: 'native',
                assetOutScope: RECEIVE_SCOPE,
                scope: SCOPE,
            })
        })
    })

    it('resumes a same-chain swap with no receive scope', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'algorand', assetId: '456' },
            payAmount: '2.5',
        }

        const { rerender } = renderHook(() => useSwapScreen())
        rerender()

        expect(mockSetToAsset).toHaveBeenCalledWith('456')
    })

    it('ignores a deeplink assetOut on another chain', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'ethereum', assetId: 'native' },
        }

        const { rerender } = renderHook(() => useSwapScreen())
        rerender()

        expect(mockSetToAsset).toHaveBeenCalledWith('31566704')
        expect(mockSetToAsset).not.toHaveBeenCalledWith(
            'native',
            expect.anything(),
        )
    })

    it('returns the same resumed amount across renders', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'algorand', assetId: '31566704' },
            payAmount: '2.5',
        }

        const { result, rerender } = renderHook(() => useSwapScreen())
        const first = result.current.initialPayAmount
        rerender()

        expect(result.current.initialPayAmount).toBe(first)
    })

    it('has no amount to restore for an ordinary visit', () => {
        routeParams.current = {
            assetIn: { chainId: 'algorand', assetId: '123' },
            assetOut: { chainId: 'algorand', assetId: '31566704' },
        }

        const { result } = renderHook(() => useSwapScreen())

        expect(result.current.initialPayAmount).toBeUndefined()
    })

    it('opens the support page when the info button is pressed', () => {
        const { result } = renderHook(() => useSwapScreen())

        result.current.handleInfoPress()

        expect(mockPushWebView).toHaveBeenCalledWith({
            url: expect.any(String),
        })
    })

    it('asks for the swap introduction once, then remembers it was seen', async () => {
        mockRequestBottomSheet.mockResolvedValue('start')

        const { result, rerender } = renderHook(() => useSwapScreen())

        await vi.waitFor(() =>
            expect(mockRequestBottomSheet).toHaveBeenCalled(),
        )
        rerender()

        expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
        expect(mockMarkIntroductionSeen).toHaveBeenCalled()
        expect(result.current.handleInfoPress).toBeDefined()
    })
})
