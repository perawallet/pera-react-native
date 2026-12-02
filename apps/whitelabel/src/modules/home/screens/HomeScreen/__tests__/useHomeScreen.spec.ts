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

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn() },
    portfolio: { holdings: [], isLoading: false } as Record<string, unknown>,
    activity: { rows: [], listState: 'empty' } as Record<string, unknown>,
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@modules/portfolio', () => ({
    usePortfolio: () => mocks.portfolio,
}))

vi.mock('@modules/activity', () => ({
    useActivity: () => mocks.activity,
}))

import { useSendStore } from '@modules/send'
import { useHomeScreen } from '../useHomeScreen'

describe('useHomeScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.portfolio = { holdings: [], isLoading: false }
        mocks.activity = { rows: [], listState: 'empty', isSearchPaused: false }
    })

    it('exposes the portfolio', () => {
        const { result } = renderHook(() => useHomeScreen())

        expect(result.current.portfolio).toBe(mocks.portfolio)
    })

    it('opens a fresh send flow at asset selection', () => {
        useSendStore.getState().setAsset({ assetId: '0' } as never)
        useSendStore.getState().setRecipient('LEFTOVER')
        const { result } = renderHook(() => useHomeScreen())

        act(() => result.current.goToSend())

        expect(useSendStore.getState()).toMatchObject({
            asset: null,
            recipient: null,
        })
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Send', {
            screen: 'SelectAsset',
        })
    })

    it('opens receive without a preselected chain', () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() => result.current.goToReceive())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Receive', {})
    })

    it('opens settings', () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() => result.current.goToSettings())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Settings')
    })

    it('lists the holdings, then the activity under its title', () => {
        mocks.portfolio = {
            holdings: [{ key: 'algorand:0' }],
            isLoading: false,
        }
        mocks.activity = {
            rows: [{ key: 'algorand:TX1' }, { key: 'algorand:TX2' }],
            listState: 'rows',
            isSearchPaused: false,
        }

        const { result } = renderHook(() => useHomeScreen())

        expect(result.current.items.map(item => item.kind)).toEqual([
            'holding',
            'activity-title',
            'activity',
            'activity',
        ])
    })

    it('shows skeletons while a section loads and its empty state once it has nothing', () => {
        mocks.portfolio = { holdings: [], isLoading: true }

        const { result } = renderHook(() => useHomeScreen())
        const kinds = result.current.items.map(item => item.kind)

        expect(kinds.slice(0, kinds.indexOf('activity-title'))).toEqual(
            expect.arrayContaining(['skeleton']),
        )
        expect(kinds.at(-1)).toBe('activity-empty')
        expect(new Set(result.current.items.map(item => item.key)).size).toBe(
            kinds.length,
        )
    })

    it.each([
        ['failed', 'activity-failed'],
        ['search-older', 'activity-search-older'],
        ['loading', 'skeleton'],
    ])('gives the %s activity state its own item kind', (listState, kind) => {
        mocks.activity = { rows: [], listState, isSearchPaused: false }

        const { result } = renderHook(() => useHomeScreen())

        expect(result.current.items.at(-1)?.kind).toBe(kind)
    })

    it('offers Search older below the rows while the search is paused', () => {
        mocks.activity = {
            rows: [{ key: 'algorand:TX1' }],
            listState: 'rows',
            isSearchPaused: true,
        }

        const { result } = renderHook(() => useHomeScreen())

        expect(result.current.items.slice(-2).map(item => item.kind)).toEqual([
            'activity',
            'activity-search-older',
        ])
    })

    it("opens a holding's asset detail on its chain", () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() =>
            result.current.openAsset({
                assetId: '0',
                chainId: 'algorand',
            } as never),
        )

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('AssetDetail', {
            assetId: '0',
            chainId: 'algorand',
        })
    })

    it("opens a row's transaction detail", () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() =>
            result.current.openTransaction({
                chainId: 'algorand',
                txId: 'TX1',
            } as never),
        )

        expect(mocks.navigation.navigate).toHaveBeenCalledWith(
            'TransactionDetail',
            { chainId: 'algorand', txId: 'TX1' },
        )
    })
})
