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

import { beforeEach, describe, expect, it } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'

import {
    FAKE_CHAIN_ID,
    FAKE_SCOPE,
    registerFakeChain,
} from '../../../__tests__/fakeChains'
import type { RampOrderApiResponse } from '../schema'
import { transformRampOrder } from '../transformers'

const FAKE_CAIP2 = 'fake:main'

const optInStep = (chain = FAKE_CAIP2) => ({
    kind: 'sign_transactions',
    purpose: 'opt_in',
    chain,
    fee_delegation: {
        account: 'RECEIVER',
        include_asset_opt_in_mbr: true,
        opt_in_asset_ids: ['31566704'],
    },
    transactions: ['unsigned-opt-in'],
})

const order = (
    steps: RampOrderApiResponse['steps'],
    expiresAt: RampOrderApiResponse['expires_at'] = null,
): RampOrderApiResponse => ({
    order_id: 'order-1',
    status: 'pending',
    expires_at: expiresAt,
    steps,
})

describe('transformRampOrder', () => {
    beforeEach(() => {
        getProvider().chains.reset()
        registerFakeChain({ chainId: FAKE_CHAIN_ID, caip2: FAKE_CAIP2 })
    })

    it('maps a checkout step to a Meld order', () => {
        expect(
            transformRampOrder(
                order([
                    {
                        kind: 'open_checkout',
                        url: 'https://checkout.example/pay',
                    },
                ]),
            ),
        ).toEqual({
            kind: 'meld',
            orderId: 'order-1',
            checkoutUrl: 'https://checkout.example/pay',
            optIn: null,
        })
    })

    it.each([
        { kind: 'open_checkout', url: 'https://checkout.example/pay' },
        { kind: 'deposit_instructions', address: 'PAYIN' },
    ])('keeps the opt-in the router asks for before a $kind step', nextStep => {
        const result = transformRampOrder(order([optInStep(), nextStep]))

        expect(result.optIn).toEqual({
            scope: FAKE_SCOPE,
            address: 'RECEIVER',
            assetIds: ['31566704'],
        })
    })

    it('refuses an opt-in on a chain the wallet does not run', () => {
        expect(() =>
            transformRampOrder(
                order([
                    optInStep('nope:1'),
                    { kind: 'deposit_instructions', address: 'PAYIN' },
                ]),
            ),
        ).toThrow(/unknown chain/)
    })

    it('refuses an opt-in step that names no account', () => {
        const { fee_delegation: _omitted, ...withoutDelegation } = optInStep()

        expect(() =>
            transformRampOrder(
                order([
                    withoutDelegation,
                    { kind: 'deposit_instructions', address: 'PAYIN' },
                ]),
            ),
        ).toThrow()
    })

    it('rejects a checkout URL that is not https', () => {
        expect(() =>
            transformRampOrder(
                order([
                    {
                        kind: 'open_checkout',
                        url: 'http://checkout.example/pay',
                    },
                ]),
            ),
        ).toThrow()
    })

    it('maps deposit instructions with a memo to an XO order with its expiry', () => {
        expect(
            transformRampOrder(
                order(
                    [
                        {
                            kind: 'deposit_instructions',
                            address: 'PAYIN',
                            memo: '12345',
                        },
                    ],
                    '2026-11-19T12:00:00Z',
                ),
            ),
        ).toEqual({
            kind: 'xo',
            orderId: 'order-1',
            deposit: { address: 'PAYIN', memo: '12345' },
            expiresAt: '2026-11-19T12:00:00Z',
            optIn: null,
        })
    })

    it.each([null, 'soon'])(
        'has a null expiry when the router sends %s',
        expiresAt => {
            const result = transformRampOrder(
                order(
                    [{ kind: 'deposit_instructions', address: 'PAYIN' }],
                    expiresAt,
                ),
            )

            expect(result).toMatchObject({ expiresAt: null })
        },
    )

    it('maps deposit instructions without a memo to a null memo', () => {
        const result = transformRampOrder(
            order([
                { kind: 'deposit_instructions', address: 'PAYIN', memo: null },
            ]),
        )

        expect(result).toMatchObject({ deposit: { memo: null } })
    })

    it('ignores a signing step that is not an opt-in beside the deposit instructions', () => {
        const result = transformRampOrder(
            order([
                { kind: 'sign_transactions', transactions: ['x'] },
                { kind: 'deposit_instructions', address: 'PAYIN' },
            ]),
        )

        expect(result.kind).toBe('xo')
    })

    it('throws when no step says where to go next', () => {
        expect(() =>
            transformRampOrder(
                order([{ kind: 'sign_transactions', transactions: ['x'] }]),
            ),
        ).toThrow(/no checkout or deposit step/)
    })
})
