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
import { Decimal } from 'decimal.js'
import { render, fireEvent, screen } from '@test-utils/render'
import { CurrencyAmount } from '@components/CurrencyAmount'
import { PreferredAmount } from '@components/PreferredAmount'
import { TotalWithSecondaryCrypto } from '../TotalWithSecondaryCrypto'

vi.mock('@components/CurrencyAmount', () => ({
    CurrencyAmount: vi.fn(() => null),
}))

vi.mock('@components/PreferredAmount', () => ({
    PreferredAmount: vi.fn(() => null),
}))

const mocks = vi.hoisted(() => ({
    secondaryCrypto: {} as Record<string, unknown>,
    toggleShownFirst: vi.fn(),
}))

vi.mock('@hooks/useSecondaryCrypto', () => ({
    useSecondaryCrypto: () => mocks.secondaryCrypto,
}))

const ALGO = {
    chainId: 'algorand',
    symbol: 'ALGO',
    name: 'Algorand',
    assetId: '0',
}

type AmountProps = { value?: Decimal; variant?: string }
const fiatProps = () =>
    vi.mocked(PreferredAmount).mock.calls.at(-1)?.[0] as AmountProps
const cryptoProps = () =>
    vi.mocked(CurrencyAmount).mock.calls.at(-1)?.[0] as AmountProps

const renderTotal = (selectedValue?: Decimal) =>
    render(
        <TotalWithSecondaryCrypto
            testID='total'
            variant='h1'
            usdValue={new Decimal(100)}
            preferredValue={new Decimal(200)}
            selectedValue={selectedValue}
        />,
    )

describe('TotalWithSecondaryCrypto', () => {
    beforeEach(() => {
        vi.mocked(PreferredAmount).mockClear()
        vi.mocked(CurrencyAmount).mockClear()
        mocks.toggleShownFirst.mockReset()
        mocks.secondaryCrypto = {
            selected: ALGO,
            isShownFirst: false,
            toggleShownFirst: mocks.toggleShownFirst,
            usdToSelected: (usd: Decimal | null) => usd?.div(4) ?? null,
        }
    })

    it('shows only the fiat total while the crypto value is off', () => {
        mocks.secondaryCrypto.selected = null

        renderTotal()

        expect(fiatProps()).toMatchObject({
            variant: 'h1',
            value: new Decimal(200),
        })
        expect(CurrencyAmount).not.toHaveBeenCalled()
        expect(screen.queryByTestId('total_swap')).toBeNull()
    })

    it('shows the crypto value small under the fiat total, and swaps on tap', () => {
        renderTotal()

        expect(fiatProps().variant).toBe('h1')
        expect(cryptoProps()).toMatchObject({
            variant: 'body',
            value: new Decimal(25),
        })

        fireEvent.click(screen.getByTestId('total_swap'))
        expect(mocks.toggleShownFirst).toHaveBeenCalledOnce()
    })

    it('shows the crypto value large when the user swapped', () => {
        mocks.secondaryCrypto.isShownFirst = true

        renderTotal()

        expect(cryptoProps().variant).toBe('h1')
        expect(fiatProps().variant).toBe('body')
    })

    it('converts a scrubbed chart point at the total’s ratio, so both figures match', () => {
        renderTotal(new Decimal(50))

        expect(fiatProps().value).toEqual(new Decimal(50))
        // 50 preferred × (100 USD / 200 preferred) = 25 USD → 25 / 4
        expect(cryptoProps().value).toEqual(new Decimal('6.25'))
    })

    it('drops the crypto line for a scrubbed point with no value', () => {
        renderTotal(null as unknown as Decimal)

        expect(CurrencyAmount).not.toHaveBeenCalled()
        expect(fiatProps().value).toBeNull()
    })
})
