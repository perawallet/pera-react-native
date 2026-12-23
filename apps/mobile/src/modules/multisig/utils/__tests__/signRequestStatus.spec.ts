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

// @vitest-environment node

// @vitest-environment node

import { describe, it, expect } from 'vitest'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import { getSignedResponseCount } from '../signRequestStatus'

type CountedRequest = Pick<
    MultisigSignRequest,
    'multisigAccount' | 'transactionLists'
>

const requestWith = (
    participantAddresses: string[],
    transactionLists: Array<{
        responses: Array<{ address: string; response: string }>
    }>,
    threshold = 2,
): CountedRequest =>
    ({
        multisigAccount: { participantAddresses, threshold },
        transactionLists,
    }) as unknown as CountedRequest

describe('getSignedResponseCount', () => {
    it('counts only the responses marked as signed', () => {
        const request = requestWith(
            ['A', 'B', 'C', 'D'],
            [
                {
                    responses: [
                        { address: 'A', response: 'signed' },
                        { address: 'B', response: 'pending' },
                        { address: 'C', response: 'signed' },
                        { address: 'D', response: 'rejected' },
                    ],
                },
            ],
        )
        expect(getSignedResponseCount(request)).toBe(2)
    })

    it('counts a signature for every slot its participant holds', () => {
        const request = requestWith(
            ['A', 'B', 'A'],
            [{ responses: [{ address: 'A', response: 'signed' }] }],
        )
        expect(getSignedResponseCount(request)).toBe(2)
    })

    it('never counts more signatures than the threshold needs', () => {
        const request = requestWith(
            ['A', 'B', 'A'],
            [
                {
                    responses: [
                        { address: 'B', response: 'signed' },
                        { address: 'A', response: 'signed' },
                    ],
                },
            ],
        )
        expect(getSignedResponseCount(request)).toBe(2)
    })

    it('returns 0 when no response is signed', () => {
        const request = requestWith(
            ['A', 'B'],
            [
                {
                    responses: [
                        { address: 'A', response: 'pending' },
                        { address: 'B', response: 'rejected' },
                    ],
                },
            ],
        )
        expect(getSignedResponseCount(request)).toBe(0)
    })

    it('returns 0 when the first transaction list has no responses', () => {
        expect(
            getSignedResponseCount(requestWith(['A'], [{ responses: [] }])),
        ).toBe(0)
    })

    it('returns 0 when there is no transaction list at all', () => {
        expect(getSignedResponseCount(requestWith(['A'], []))).toBe(0)
    })
})
