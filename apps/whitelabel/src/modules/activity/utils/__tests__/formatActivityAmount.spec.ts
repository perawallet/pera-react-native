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

import { describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'

// The global stub formats nothing real; these assert the shared formatter's actual output.
vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual('@packages/shared/src/utils/strings')),
    ...(await vi.importActual('@packages/shared/src/models/constants')),
}))
import {
    formatActivityAmount,
    signedActivityAmountOf,
} from '../formatActivityAmount'

describe('formatActivityAmount', () => {
    it('shows two decimals, then the symbol', () => {
        expect(formatActivityAmount(new Decimal('1.5'), 6, 'ALGO')).toBe(
            '1.50 ALGO',
        )
        expect(formatActivityAmount(new Decimal('1234.567'), 6, 'ALGO')).toBe(
            '1,234.57 ALGO',
        )
    })

    it('extends an amount that would read 0.00 to its first significant digit', () => {
        expect(formatActivityAmount(new Decimal('0.004'), 6, 'ALGO')).toBe(
            '0.004 ALGO',
        )
    })

    it('keeps five significant digits, rounded down, for an asset past six decimals', () => {
        expect(formatActivityAmount(new Decimal('0.0000575'), 18, 'ETH')).toBe(
            '0.0000575 ETH',
        )
        expect(
            formatActivityAmount(
                new Decimal('0.013499892065126118'),
                18,
                'ETH',
            ),
        ).toBe('0.013499 ETH')
    })

    it('leaves the symbol off when there is none', () => {
        expect(formatActivityAmount(new Decimal(3), 0, '')).toBe('3')
    })
})

describe('signedActivityAmountOf', () => {
    const row = { amount: new Decimal(2), decimals: 6, symbol: 'ALGO' }

    it('signs an amount by its direction', () => {
        expect(signedActivityAmountOf({ ...row, direction: 'in' })).toBe(
            '+2.00 ALGO',
        )
        expect(signedActivityAmountOf({ ...row, direction: 'out' })).toBe(
            '-2.00 ALGO',
        )
        expect(signedActivityAmountOf({ ...row, direction: 'self' })).toBe(
            '2.00 ALGO',
        )
    })

    it('shows nothing for a row that moved no asset', () => {
        expect(
            signedActivityAmountOf({ ...row, amount: null, direction: 'out' }),
        ).toBeUndefined()
    })

    it('shows the amount of an asset without a unit name', () => {
        expect(
            signedActivityAmountOf({
                amount: new Decimal(1),
                decimals: 0,
                symbol: '',
                direction: 'in',
            }),
        ).toBe('+1')
    })

    it('leaves a zero unsigned', () => {
        expect(
            signedActivityAmountOf({
                ...row,
                amount: new Decimal(0),
                direction: 'out',
            }),
        ).toBe('0.00 ALGO')
    })

    it('shows every decimal when exact, where the row rounds', () => {
        const amount = new Decimal('1.999999')

        expect(
            signedActivityAmountOf({ ...row, amount, direction: 'out' }),
        ).toBe('-2.00 ALGO')
        expect(
            signedActivityAmountOf(
                { ...row, amount, direction: 'out' },
                { isExact: true },
            ),
        ).toBe('-1.999999 ALGO')
        expect(
            signedActivityAmountOf(
                { ...row, direction: 'out' },
                { isExact: true },
            ),
        ).toBe('-2.00 ALGO')
    })
})
