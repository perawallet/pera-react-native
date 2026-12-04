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
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inviteUser, requestTransfer, toPqeTransaction } from '../endpoints'
import { signedRequest } from '../flows'
import type { PqeSessionContext } from '../models'

vi.mock('../flows', () => ({ signedRequest: vi.fn() }))

const context = { apiUrl: 'http://pqe', token: 't' } as PqeSessionContext

const apiTransaction = {
    id: 'tx_1',
    status: 'pending_approval',
    source: { walletId: 'wal_1' },
    destination: { address: 'ADDR' },
    asset: 'algorand-localnet:native',
    amount: '123456789012345678901',
    approvalId: 'apr_1',
    createdAt: '2026-01-01T00:00:00Z',
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('toPqeTransaction', () => {
    it('keeps a base-unit amount beyond 2^53 exact', () => {
        const tx = toPqeTransaction(apiTransaction)

        expect(tx.amount?.toFixed()).toBe('123456789012345678901')
        expect(tx.walletId).toBe('wal_1')
        expect(tx.destinationAddress).toBe('ADDR')
    })
})

describe('requestTransfer', () => {
    it('signs the transfer with the estimated fee as its ceiling', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(JSON.stringify({ fee: { amount: '1000' } })),
            ),
        )
        vi.mocked(signedRequest).mockResolvedValue(apiTransaction)

        await requestTransfer(context, {
            walletId: 'wal_1',
            destination: 'ADDR',
            asset: 'algorand-localnet:native',
            amount: new Decimal('2500000'),
        })

        const [, method, path, body] = vi.mocked(signedRequest).mock.calls[0]
        expect([method, path]).toEqual(['POST', '/v1/transactions'])
        expect(JSON.parse(body as string)).toMatchObject({
            operation: 'transfer',
            source: { walletId: 'wal_1' },
            destination: { type: 'one_time_address', address: 'ADDR' },
            amount: '2500000',
            feeCeiling: '1000',
            validityLimit: 1000,
        })
    })
})

describe('inviteUser', () => {
    it("links the invitation on the console's register page", async () => {
        vi.mocked(signedRequest).mockResolvedValue({
            id: 'usr_1',
            invitation: { token: 'a/b+c', expiresAt: '2026-12-11T00:00:00Z' },
        })

        const invitation = await inviteUser(
            { ...context, origin: 'http://localhost:3000' },
            {
                name: 'Bob',
                email: 'bob@example.com',
                roles: [{ role: 'approver' }],
            },
        )

        expect(vi.mocked(signedRequest).mock.lastCall?.slice(1, 3)).toEqual([
            'POST',
            '/v1/users',
        ])
        expect(invitation).toEqual({
            userId: 'usr_1',
            link: 'http://localhost:3000/register?token=a%2Fb%2Bc',
            expiresAt: '2026-12-11T00:00:00Z',
        })
    })
})
