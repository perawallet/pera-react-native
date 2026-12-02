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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useRecipientPoisoningGate } from '../useRecipientPoisoningGate'

const mocks = vi.hoisted(() => ({ assessRecipient: vi.fn() }))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const RECIPIENT = 'RECIPIENT'

vi.mock('../useSendScope', () => ({
    useSendScope: () => ({ scope: SCOPE }),
}))

const SIGNABLE = { chains: { algorand: { address: 'OWN' } } }

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => [
        SIGNABLE,
        { chains: { algorand: { address: 'WATCHED' } } },
        { chains: { ethereum: { address: '0xOWN' } } },
    ],
    useSigningAccounts: () => [SIGNABLE],
    addressOn: (
        account: { chains: Record<string, { address: string }> },
        scope: { chainId: string },
    ) => account.chains[scope.chainId]?.address,
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAddressPoisoningQuery: () => ({
        assessRecipient: mocks.assessRecipient,
    }),
}))

describe('useRecipientPoisoningGate', () => {
    beforeEach(() => {
        mocks.assessRecipient.mockResolvedValue(null)
    })

    it('lets a recipient with no risk through without a warning', async () => {
        const { result } = renderHook(() => useRecipientPoisoningGate())

        let isApproved = false
        await act(async () => {
            isApproved = await result.current.screenRecipient(RECIPIENT)
        })

        expect(isApproved).toBe(true)
        expect(result.current.review).toBeNull()
    })

    it("screens against the chain's own addresses, with only signing accounts as senders", async () => {
        const { result } = renderHook(() => useRecipientPoisoningGate())

        await act(() => result.current.screenRecipient(RECIPIENT))

        expect(mocks.assessRecipient).toHaveBeenCalledWith({
            recipient: RECIPIENT,
            scope: SCOPE,
            ownAddresses: ['OWN', 'WATCHED'],
            senders: ['OWN'],
            contactAddresses: [],
        })
    })

    it.each([
        [true, true],
        [false, false],
    ])(
        'holds a flagged recipient until the user decides (continue: %s)',
        async (isContinue, expected) => {
            const risk = { kind: 'lookalike', similarTo: 'OWN' }
            mocks.assessRecipient.mockResolvedValue(risk)
            const { result } = renderHook(() => useRecipientPoisoningGate())

            let pending: Promise<boolean> = Promise.resolve(false)
            await act(async () => {
                pending = result.current.screenRecipient(RECIPIENT)
            })
            expect(result.current.review).toEqual({
                address: RECIPIENT,
                risk,
            })

            act(() => result.current.decide(isContinue))

            await expect(pending).resolves.toBe(expected)
            expect(result.current.review).toBeNull()
        },
    )

    it('lets the send through when screening itself fails', async () => {
        mocks.assessRecipient.mockRejectedValue(new Error('no codec'))
        const { result } = renderHook(() => useRecipientPoisoningGate())

        let isApproved = false
        await act(async () => {
            isApproved = await result.current.screenRecipient(RECIPIENT)
        })

        expect(isApproved).toBe(true)
        expect(result.current.review).toBeNull()
    })
})
