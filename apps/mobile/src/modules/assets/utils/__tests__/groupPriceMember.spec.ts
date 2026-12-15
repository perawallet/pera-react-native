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

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Decimal } from 'decimal.js'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import type { GroupedHoldingMember } from '../groupedHoldings'
import { groupPriceMemberOf } from '../groupPriceMember'

type Holding = { scope: ChainScope; assetId: string }

const member = (
    chainId: 'algorand' | 'ethereum',
    usdPrice: Nullable<Decimal>,
    assetId: string = 'token',
): GroupedHoldingMember<Holding> => ({
    holding: { scope: { chainId, networkId: 'mainnet' }, assetId },
    asset: null,
    displayAmount: new Decimal(1),
    usdPrice,
    usdChange24hPercent: null,
    isUnreadZero: false,
})

describe('groupPriceMemberOf', () => {
    beforeEach(() => {
        registerEthereumChain()
    })

    afterEach(() => {
        restoreAlgorandOnlyChains()
    })

    it('takes a priced native coin over a priced token that comes first', () => {
        const native = member('ethereum', new Decimal(3), 'native')

        expect(
            groupPriceMemberOf([member('algorand', new Decimal(2)), native]),
        ).toBe(native)
    })

    it('takes the first priced member when the native one is unpriced', () => {
        const priced = member('algorand', new Decimal(2))

        expect(
            groupPriceMemberOf([member('ethereum', null, 'native'), priced]),
        ).toBe(priced)
    })

    it('skips a zero price for a later one', () => {
        const priced = member('ethereum', new Decimal(3))

        expect(
            groupPriceMemberOf([member('algorand', new Decimal(0)), priced]),
        ).toBe(priced)
    })

    it('is undefined when no member is priced', () => {
        expect(
            groupPriceMemberOf([
                member('algorand', null),
                member('ethereum', null),
            ]),
        ).toBeUndefined()
    })
})
