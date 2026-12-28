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

import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { algorandDeeplinkAdapter } from '../adapter'
import {
    inferKeyregType,
    toAlgorandPeraLinkAction,
    toAlgorandPeraLinkPaymentData,
} from '../pera-link'

describe('toAlgorandPeraLinkAction', () => {
    it('lands every wire name on its field', () => {
        expect(
            toAlgorandPeraLinkAction('S', {
                type: 'online',
                votekey: 'vote',
                selkey: 'selection',
                sprfkey: 'proof',
                votefst: '1300',
                votelst: '11300',
                votekd: '100',
                fee: '2000',
                note: 'editable',
                xnote: 'locked',
            }),
        ).toEqual({
            family: 'algorand',
            action: 'keyreg',
            sender: 'S',
            keyregType: 'online',
            voteKey: 'vote',
            selectionKey: 'selection',
            stateProofKey: 'proof',
            voteFirst: '1300',
            voteLast: '11300',
            voteKeyDilution: '100',
            fee: new Decimal(2000),
            note: 'editable',
            xnote: 'locked',
        })
    })

    it('lets an explicit type win over the keys', () => {
        expect(
            toAlgorandPeraLinkAction('S', { type: 'offline', votekey: 'k' }),
        ).toMatchObject({ keyregType: 'offline' })
    })

    it('infers online from any participation key, and offline from none', () => {
        expect(toAlgorandPeraLinkAction('S', { votefst: '1' })).toMatchObject({
            keyregType: 'online',
        })
        expect(toAlgorandPeraLinkAction('S', {})).toMatchObject({
            keyregType: 'offline',
        })
    })

    // The handler refuses the incomplete set; going offline instead would drop
    // the user's node out of consensus.
    it('reads a partial key set as online', () => {
        expect(
            toAlgorandPeraLinkAction('S', { selkey: 'selection' }),
        ).toMatchObject({ keyregType: 'online' })
    })

    it('ignores a type that is neither online nor offline', () => {
        expect(toAlgorandPeraLinkAction('S', { type: 'keyreg' })).toMatchObject(
            { keyregType: 'offline' },
        )
    })

    it('is undefined for a fee that is not digits', () => {
        expect(toAlgorandPeraLinkAction('S', { fee: 'abc' })).toBeUndefined()
        expect(toAlgorandPeraLinkAction('S', { fee: '1.5' })).toBeUndefined()
    })

    it('reads an empty fee as absent', () => {
        const action = toAlgorandPeraLinkAction('S', { fee: '' })

        expect(action).toBeDefined()
        expect(action).toMatchObject({ fee: undefined })
    })

    it("is the Algorand deeplink adapter's Pera link reader", () => {
        expect(algorandDeeplinkAdapter.toPeraLinkAction).toBe(
            toAlgorandPeraLinkAction,
        )
        expect(algorandDeeplinkAdapter.toPeraLinkPaymentData).toBe(
            toAlgorandPeraLinkPaymentData,
        )
    })
})

describe('toAlgorandPeraLinkPaymentData', () => {
    it('carries the locked note, and nothing when there is none', () => {
        expect(toAlgorandPeraLinkPaymentData({ xnote: 'locked' })).toEqual({
            family: 'algorand',
            xnote: 'locked',
        })
        expect(toAlgorandPeraLinkPaymentData({})).toBeUndefined()
        expect(toAlgorandPeraLinkPaymentData({ xnote: '' })).toBeUndefined()
    })
})

describe('inferKeyregType', () => {
    it('is online when any key is present', () => {
        expect(inferKeyregType([undefined, '1'])).toBe('online')
        expect(inferKeyregType([undefined, ''])).toBe('offline')
        expect(inferKeyregType([])).toBe('offline')
    })
})
