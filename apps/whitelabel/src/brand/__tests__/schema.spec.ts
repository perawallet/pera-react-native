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

import { describe, expect, it } from 'vitest'
import { brand as defaultBrand } from '../../../brands/default/brand'
import { parseBrand } from '../schema'
import type { BrandPalette } from '../types'

const clone = () => structuredClone(defaultBrand)

describe('parseBrand', () => {
    it('accepts a valid brand', () => {
        expect(parseBrand(clone()).id).toBe('default')
    })

    it('names the brand and the failing path when a palette role is missing', () => {
        const input = clone()
        delete (input.theme.palette.light as Partial<BrandPalette>).primary

        expect(() => parseBrand(input)).toThrow(
            /default.*theme\.palette\.light\.primary/,
        )
    })

    it('rejects a malformed hex colour', () => {
        const input = clone()
        input.theme.palette.light.primary = '#12345'

        expect(() => parseBrand(input)).toThrow(
            /theme\.palette\.light\.primary/,
        )
    })

    it('rejects an empty chain list', () => {
        const input = { ...clone(), chains: [] }

        expect(() => parseBrand(input)).toThrow(/chains/)
    })

    it('rejects a dark appearance without a dark palette', () => {
        const input = clone()
        input.theme.palette.dark = undefined
        input.theme.appearance = 'dark'

        expect(() => parseBrand(input)).toThrow(/theme\.appearance/)
    })

    it('rejects a zero spacing unit', () => {
        const input = clone()
        input.theme.spacingUnit = 0

        expect(() => parseBrand(input)).toThrow(/theme\.spacingUnit/)
    })
})
