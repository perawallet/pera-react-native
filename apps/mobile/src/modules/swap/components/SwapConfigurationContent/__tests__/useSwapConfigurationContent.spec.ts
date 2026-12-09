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
import { useSwapConfigurationContent } from '../useSwapConfigurationContent'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { CUSTOM_SLIPPAGE_KEY } from '../constants'

let mockSlippage: Nullable<string> = null
let mockIsLocalCurrencyInput = false

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

vi.mock('@perawallet/wallet-core-swaps', async () => ({
    isRouterSlippage: (
        await vi.importActual<
            typeof import('@packages/swaps/src/utils/swapSlippage')
        >('@packages/swaps/src/utils/swapSlippage')
    ).isRouterSlippage,
    useSwapSettings: () => ({
        slippage: mockSlippage,
        isLocalCurrencyInput: mockIsLocalCurrencyInput,
    }),
}))

describe('useSwapConfigurationContent', () => {
    beforeEach(() => {
        mockSlippage = null
        mockIsLocalCurrencyInput = false
    })

    it('initializes with defaults when no persisted slippage and local currency off', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        expect(result.current.balanceText).toBe('')
        expect(result.current.slippageText).toBe('')
        expect(result.current.useLocalCurrency).toBe(false)
        expect(result.current.isApplyEnabled).toBe(true)
    })

    it('selects no balance preset for empty or non-matching text', () => {
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )

        expect(result.current.selectedBalancePreset).toBeNull()

        act(() => {
            result.current.setBalanceText('40')
        })

        expect(result.current.selectedBalancePreset).toBeNull()
    })

    it('selects the balance preset that the typed text matches', () => {
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )

        act(() => {
            result.current.setBalanceText('50')
        })
        expect(result.current.selectedBalancePreset).toBe(50)

        act(() => {
            result.current.setBalanceText('100')
        })
        expect(result.current.selectedBalancePreset).toBe(100)
    })

    it('choosing a balance preset fills the field and applies it', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.selectBalancePreset(75)
        })

        expect(result.current.balanceText).toBe('75')
        expect(result.current.selectedBalancePreset).toBe(75)

        act(() => {
            result.current.handleApply()
        })
        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ balancePercentage: 75 }),
        )
    })

    it('selects no slippage preset for empty or non-matching text', () => {
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )

        expect(result.current.selectedSlippagePreset).toBeNull()

        act(() => {
            result.current.setSlippageText('3')
        })

        expect(result.current.selectedSlippagePreset).toBeNull()
    })

    it('selects the slippage preset that the typed text matches, however it is written', () => {
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )

        act(() => {
            result.current.setSlippageText('0,50')
        })
        expect(result.current.selectedSlippagePreset).toBe(0.5)

        act(() => {
            result.current.setSlippageText('1.')
        })
        expect(result.current.selectedSlippagePreset).toBe(1)
    })

    it('starts with the persisted slippage preset selected, or none for a custom value', () => {
        mockSlippage = '2'
        const first = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )
        expect(first.result.current.selectedSlippagePreset).toBe(2)

        mockSlippage = '3'
        const second = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )
        expect(second.result.current.selectedSlippagePreset).toBeNull()
    })

    it('choosing a slippage preset fills the field and applies it', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.selectSlippageOption(2)
        })

        expect(result.current.slippageText).toBe('2')
        expect(result.current.selectedSlippagePreset).toBe(2)

        act(() => {
            result.current.handleApply()
        })
        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ slippageTolerance: '2' }),
        )
    })

    it('choosing Custom clears the slippage field and selects nothing', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.selectSlippageOption(1)
        })
        act(() => {
            result.current.selectSlippageOption(CUSTOM_SLIPPAGE_KEY)
        })

        expect(result.current.slippageText).toBe('')
        expect(result.current.selectedSlippagePreset).toBeNull()

        act(() => {
            result.current.handleApply()
        })
        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ slippageTolerance: null }),
        )
    })

    it('typing a value that matches no preset deselects the slippage preset', () => {
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply: vi.fn() }),
        )

        act(() => {
            result.current.selectSlippageOption(1)
        })
        act(() => {
            result.current.setSlippageText('1.5')
        })

        expect(result.current.selectedSlippagePreset).toBeNull()
    })

    it('initializes slippageText from persisted slippage', () => {
        mockSlippage = '1.5'
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        expect(result.current.slippageText).toBe('1.5')
    })

    it('initializes useLocalCurrency from the swap-scoped store flag', () => {
        mockIsLocalCurrencyInput = true
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        expect(result.current.useLocalCurrency).toBe(true)
    })

    it('applying with 50% balance invokes onApply with balancePercentage 50', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setBalanceText('50')
        })
        act(() => {
            result.current.handleApply()
        })

        expect(onApply).toHaveBeenCalledWith({
            balancePercentage: 50,
            slippageTolerance: null,
            useLocalCurrency: false,
        })
    })

    it('typing 150 in balance shows error and disables Apply', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setBalanceText('150')
        })

        expect(result.current.isBalanceError).toBe(true)
        expect(result.current.selectedBalancePreset).toBeNull()
        expect(result.current.isApplyEnabled).toBe(false)

        act(() => {
            result.current.handleApply()
        })
        expect(onApply).not.toHaveBeenCalled()
    })

    it('typing 11 in slippage shows error and disables Apply', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setSlippageText('11')
        })

        expect(result.current.slippageError).toBe('out_of_range')
        expect(result.current.selectedSlippagePreset).toBeNull()
        expect(result.current.isApplyEnabled).toBe(false)
    })

    it.each([
        ['0', 'out_of_range'],
        ['0.001', 'out_of_range'],
        ['10.001', 'out_of_range'],
        ['abc', 'out_of_range'],
        ['0.123', 'too_many_decimals'],
        ['1.234', 'too_many_decimals'],
        ['9,999', 'too_many_decimals'],
    ])('typing %s in slippage reports %s and disables Apply', (text, error) => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setSlippageText(text)
        })

        expect(result.current.slippageError).toBe(error)
        expect(result.current.isApplyEnabled).toBe(false)
    })

    it.each([
        ['1.', '1'],
        ['.5', '0.5'],
        ['0,12', '0.12'],
    ])('applies slippage %s in the form the router accepts', (text, sent) => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setSlippageText(text)
        })
        act(() => {
            result.current.handleApply()
        })

        expect(result.current.slippageError).toBeNull()
        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ slippageTolerance: sent }),
        )
    })

    it('accepts slippage within valid range', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setSlippageText('0.5')
        })

        expect(result.current.slippageError).toBeNull()
        expect(result.current.isApplyEnabled).toBe(true)
    })

    it('normalizes comma decimal separator to dot', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setSlippageText('0,5')
        })

        expect(result.current.slippageText).toBe('0.5')
        expect(result.current.slippageError).toBeNull()
    })

    it('handleApply with valid values emits expected SwapConfigurationResult', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.setBalanceText('25')
            result.current.setSlippageText('1')
            result.current.setUseLocalCurrency(true)
        })
        act(() => {
            result.current.handleApply()
        })

        expect(onApply).toHaveBeenCalledWith({
            balancePercentage: 25,
            slippageTolerance: '1',
            useLocalCurrency: true,
        })
    })

    it('toggling local currency off updates the emitted result', () => {
        mockIsLocalCurrencyInput = true
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        expect(result.current.useLocalCurrency).toBe(true)

        act(() => {
            result.current.setUseLocalCurrency(false)
        })
        act(() => {
            result.current.handleApply()
        })

        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ useLocalCurrency: false }),
        )
    })

    it('emits null balancePercentage when balance text is empty', () => {
        const onApply = vi.fn()
        const { result } = renderHook(() =>
            useSwapConfigurationContent({ scope: SCOPE, onApply }),
        )

        act(() => {
            result.current.handleApply()
        })

        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({ balancePercentage: null }),
        )
    })
})
