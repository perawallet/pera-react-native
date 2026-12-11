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

import { afterEach, describe, expect, it } from 'vitest'
import { IntegrityRequiredError } from '../../errors/integrity'
import { readBearerExpiry } from '../../utils/jwt'
import {
    createIntegrityHolds,
    readIntegrityToken,
    setIntegrityTokenProvider,
} from '../integrity-token-provider'

describe('integrity token provider', () => {
    afterEach(() => {
        setIntegrityTokenProvider(() => null)
    })

    it('returns null before any provider is registered', () => {
        expect(readIntegrityToken()).toBeNull()
    })

    it('returns the registered provider value', () => {
        setIntegrityTokenProvider(() => 'jwt-value')

        expect(readIntegrityToken()).toBe('jwt-value')
    })

    it('swallows a throwing provider', () => {
        setIntegrityTokenProvider(() => {
            throw new Error('store not hydrated')
        })

        // This runs inside a beforeRequest hook on EVERY request. A throwing
        // provider must degrade to "no token", never break the request path.
        expect(readIntegrityToken()).toBeNull()
    })
})

describe('integrity holds', () => {
    // A JWT-shaped token: holds name a token by its `exp` claim.
    const tokenExpiringAt = (exp: number) =>
        `h.${btoa(JSON.stringify({ exp }))}.s`
    const refusedWith = (token: string | null) =>
        new IntegrityRequiredError({
            code: null,
            status: 401,
            hadToken: token !== null,
            tokenExpiresAt: token === null ? null : readBearerExpiry(token),
        })

    afterEach(() => {
        setIntegrityTokenProvider(() => null)
    })

    it('holds a key refused without a token until one arrives', () => {
        const holds = createIntegrityHolds()
        holds.hold('ethereum/mainnet', refusedWith(null))

        expect(holds.isHeld('ethereum/mainnet')).toBe(true)
        expect(holds.isHeld('base/mainnet')).toBe(false)

        setIntegrityTokenProvider(() => tokenExpiringAt(2_000))

        expect(holds.isHeld('ethereum/mainnet')).toBe(false)
    })

    it('holds a key refused with a token until that token is replaced', () => {
        let token = tokenExpiringAt(1_000)
        setIntegrityTokenProvider(() => token)
        const holds = createIntegrityHolds()
        holds.hold('ethereum/mainnet', refusedWith(token))

        expect(holds.isHeld('ethereum/mainnet')).toBe(true)

        token = tokenExpiringAt(2_000)

        expect(holds.isHeld('ethereum/mainnet')).toBe(false)
    })

    it('does not hold the token that replaced the refused one while the request was out', () => {
        const refused = tokenExpiringAt(1_000)
        setIntegrityTokenProvider(() => tokenExpiringAt(2_000))
        const holds = createIntegrityHolds()

        holds.hold('ethereum/mainnet', refusedWith(refused))

        expect(holds.isHeld('ethereum/mainnet')).toBe(false)
    })
})
