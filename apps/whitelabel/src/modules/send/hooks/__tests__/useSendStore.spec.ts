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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import { registerStore } from '@perawallet/wallet-core-shared'
import type { HoldingRowModel } from '@modules/portfolio'
import { useSendStore } from '../useSendStore'

// Read at import: the setup file clears mock calls after every test.
const registration = vi
    .mocked(registerStore)
    .mock.calls.map(([entry]) => entry)
    .find(entry => entry.name === 'send-store')

const ALGO: HoldingRowModel = {
    key: 'algorand:0',
    assetId: '0',
    chainId: 'algorand',
    name: 'Algo',
    symbol: 'ALGO',
    balance: new Decimal(10),
    decimals: 6,
    fiatValue: null,
}

describe('useSendStore', () => {
    beforeEach(() => {
        useSendStore.getState().resetState()
    })

    it('registers so a wallet wipe resets it', () => {
        useSendStore.getState().setAsset(ALGO)

        registration?.resetState()

        expect(registration).toBeDefined()
        expect(useSendStore.getState().asset).toBeNull()
    })

    it('starts a fresh send when the asset is picked', () => {
        const store = useSendStore.getState()
        store.setRecipient('RECIPIENT')
        store.setMax(new Decimal(5))
        store.confirmReview(new Decimal(5), new Decimal(1000))

        useSendStore.getState().setAsset(ALGO)

        expect(useSendStore.getState()).toMatchObject({
            asset: ALGO,
            recipient: null,
            amount: undefined,
            isMax: false,
            confirmedMaxFee: undefined,
        })
    })

    it('marks a Max amount and clears the mark on an edit', () => {
        useSendStore.getState().setMax(new Decimal('9.998'))
        expect(useSendStore.getState()).toMatchObject({
            amount: new Decimal('9.998'),
            isMax: true,
        })

        useSendStore.getState().setAmount(new Decimal(3))
        expect(useSendStore.getState()).toMatchObject({
            amount: new Decimal(3),
            isMax: false,
        })
    })

    it('keeps the Max mark when the review re-sizes the amount', () => {
        useSendStore.getState().setMax(new Decimal(5))

        useSendStore
            .getState()
            .confirmReview(new Decimal('4.99'), new Decimal(1000))

        expect(useSendStore.getState()).toMatchObject({
            amount: new Decimal('4.99'),
            isMax: true,
            confirmedMaxFee: new Decimal(1000),
        })
    })

    it('remembers a send started from the asset’s own screen', () => {
        useSendStore.getState().setAsset(ALGO, 'asset')
        expect(useSendStore.getState().origin).toBe('asset')

        useSendStore.getState().setAsset(ALGO)
        expect(useSendStore.getState().origin).toBe('home')
    })

    it('drops a look-alike acknowledgement when the recipient changes', () => {
        useSendStore.getState().setRecipient('FIRST')
        useSendStore.getState().setIsRecipientAcknowledged(true)

        useSendStore.getState().setRecipient('SECOND')

        expect(useSendStore.getState().isRecipientAcknowledged).toBe(false)
    })

    it('resets everything', () => {
        useSendStore.getState().setAsset(ALGO)
        useSendStore.getState().setRecipient('RECIPIENT')

        useSendStore.getState().resetState()

        expect(useSendStore.getState()).toMatchObject({
            asset: null,
            recipient: null,
            amount: undefined,
            isMax: false,
        })
    })
})
