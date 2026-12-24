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
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSwapChainFilter } from '../useSwapChainFilter'

const TWO_CHAINS: ChainId[] = ['algorand', 'ethereum']

describe('useSwapChainFilter', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('offers no chips for one chain', () => {
        const { result } = renderHook(() =>
            useSwapChainFilter({
                chainIds: ['algorand'],
                variant: 'from',
            }),
        )

        expect(result.current.chainOptions).toEqual([])
        expect(result.current.visibleChainIds).toEqual(['algorand'])
    })

    it('offers All, then each chain, with the variant in the test ids', () => {
        const { result } = renderHook(() =>
            useSwapChainFilter({
                chainIds: TWO_CHAINS,
                variant: 'to',
            }),
        )

        expect(result.current.chainOptions.map(o => o.testID)).toEqual([
            'swap_to_chain_filter_all',
            'swap_to_chain_filter_algorand',
            'swap_to_chain_filter_ethereum',
        ])
        expect(result.current.selectedChainId).toBeNull()
        expect(result.current.visibleChainIds).toEqual(TWO_CHAINS)
    })

    it.each(['from', 'to'] as const)(
        'draws an icon on each %s chain chip but not on All',
        variant => {
            const { result } = renderHook(() =>
                useSwapChainFilter({
                    chainIds: TWO_CHAINS,
                    variant,
                }),
            )

            expect(
                result.current.chainOptions.map(
                    o => o.renderIcon !== undefined,
                ),
            ).toEqual([false, true, true])
        },
    )

    it('narrows to the picked chain', () => {
        const { result } = renderHook(() =>
            useSwapChainFilter({
                chainIds: TWO_CHAINS,
                variant: 'from',
            }),
        )

        act(() => result.current.handleSelectChain('ethereum'))

        expect(result.current.selectedChainId).toBe('ethereum')
        expect(result.current.visibleChainIds).toEqual(['ethereum'])
    })

    it('falls back to All when the picked chain leaves the list', () => {
        const { result, rerender } = renderHook(
            ({ chainIds }) => useSwapChainFilter({ chainIds, variant: 'from' }),
            { initialProps: { chainIds: TWO_CHAINS } },
        )
        act(() => result.current.handleSelectChain('ethereum'))

        rerender({ chainIds: ['algorand'] })

        expect(result.current.selectedChainId).toBeNull()
        expect(result.current.visibleChainIds).toEqual(['algorand'])
    })
})
