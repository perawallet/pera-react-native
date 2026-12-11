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
import { readBearerExpiry } from '../jwt'

const bearerWith = (claims: unknown) =>
    `h.${btoa(JSON.stringify(claims)).replace(/\+/g, '-').replace(/\//g, '_')}.s`

describe('readBearerExpiry', () => {
    it('reads the exp claim in epoch ms', () => {
        expect(readBearerExpiry(bearerWith({ exp: 1_700_000_000 }))).toBe(
            1_700_000_000_000,
        )
    })

    it.each([
        ['no exp claim', bearerWith({ sub: 'install-1' })],
        ['a non-numeric exp', bearerWith({ exp: 'soon' })],
        ['no payload', 'opaque-token'],
        ['an unreadable payload', 'h.%%%.s'],
    ])('answers null for %s', (_case, bearer) => {
        expect(readBearerExpiry(bearer)).toBeNull()
    })
})
