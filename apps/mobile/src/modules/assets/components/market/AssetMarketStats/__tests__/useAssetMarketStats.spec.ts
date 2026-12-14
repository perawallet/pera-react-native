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
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { useAssetMarketStats } from '../useAssetMarketStats'

// The real formatter: the separator it picks for a language is what's tested.
vi.mock('@perawallet/wallet-core-shared', async () =>
    vi.importActual('@perawallet/wallet-core-shared'),
)

const language = vi.hoisted(() => ({ current: 'de' }))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string) => key,
        currentLanguage: language.current,
    }),
}))

const ALGO = { assetId: '0', decimals: 6 } as PeraAsset
const supply = {
    labelKey: i18nKey('asset_details.markets.total_supply'),
    infoBodyKey: i18nKey('asset_details.markets.total_supply_info_body'),
    amount: new Decimal('10000000000000000'),
}

describe('useAssetMarketStats', () => {
    it("formats the supply with the app language's separator, and again after it changes", () => {
        language.current = 'de'
        const { result, rerender } = renderHook(() =>
            useAssetMarketStats({ assetDetails: ALGO, supply }),
        )
        expect(result.current.supplyText).toBe('10,00B')

        language.current = 'en'
        rerender()

        expect(result.current.supplyText).toBe('10.00B')
    })

    it('shows the placeholder when the supply is unknown', () => {
        const { result } = renderHook(() =>
            useAssetMarketStats({
                assetDetails: ALGO,
                supply: { ...supply, amount: null },
            }),
        )

        expect(result.current.supplyText).not.toMatch(/\d/)
    })
})
