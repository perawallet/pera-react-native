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

import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    test,
    vi,
} from 'vitest'
import { generateAccount } from 'algosdk'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { concatBytes } from '@perawallet/wallet-core-shared'
import { SubmissionError } from '@perawallet/wallet-core-signing'
import {
    mockAlgodPendingTransaction,
    mockAlgodStatus,
    mockAlgodStatusAfterBlock,
} from '../../test-handlers'
import { makeTestAddress, makeTestPaymentTx } from './transactions'

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useNetworkStore: {
        getState: () => ({ network: 'testnet', customNetworksByChain: {} }),
        subscribe: () => () => {},
    },
}))

import { algorandBroadcasterAdapter } from '../broadcaster'
import { signedAlgorandTransactionFromBytes } from '../signedTransactions'
import { getAlgorandChainConfig } from '@perawallet/wallet-core-config'
import { ALGORAND_CHAIN_ID } from '../../chain-id'

describe('algorandBroadcasterAdapter.submitTimeoutError', () => {
    test('is a retryable unknown outcome that no node answered, naming the timeout', () => {
        const error = algorandBroadcasterAdapter.submitTimeoutError(5000)

        expect(error).toBeInstanceOf(SubmissionError)
        expect(error).toMatchObject({
            classification: 'unknown-outcome',
            isUnanswered: true,
            metadata: { retryable: true },
            nodeError: { code: 'network_unavailable' },
        })
        expect(error.message).toContain('5000ms')
    })
})

describe('algorandBroadcasterAdapter submit and waitForConfirmation', () => {
    const scope = { chainId: ALGORAND_CHAIN_ID, networkId: 'testnet' } as const
    const sender = generateAccount()
    const group = [1n, 2n].map(amount =>
        makeTestPaymentTx(sender.addr, {
            receiver: makeTestAddress(2),
            amount,
        }),
    )
    const signed = group.map(txn => txn.signTxn(sender.sk))
    const txIds = group.map(txn => txn.txID())

    const server = setupServer()
    beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
    afterEach(() => server.resetHandlers())
    afterAll(() => server.close())

    test('posts the signed bytes unchanged, concatenated in order', async () => {
        // Bytes no decoder accepts, so any re-encoding would fail or differ.
        const opaque = [
            new Uint8Array([0xc1, 0x01]),
            new Uint8Array([0xc1, 0x02]),
        ]
        let posted: Uint8Array | undefined
        server.use(
            http.post('*/v2/transactions', async ({ request }) => {
                posted = new Uint8Array(await request.arrayBuffer())
                return HttpResponse.json({ txId: txIds[0] })
            }),
        )

        await algorandBroadcasterAdapter.submit(scope, opaque)

        expect(posted).toEqual(concatBytes(...opaque))
    })

    test("submitAndAutoRefresh posts to the scope's node while another network is selected", async () => {
        let postedTo: string | undefined
        server.use(
            http.post('*/v2/transactions', ({ request }) => {
                postedTo = new URL(request.url).origin
                return HttpResponse.json({ txId: txIds[0] })
            }),
            mockAlgodStatus(),
            mockAlgodStatusAfterBlock(),
            mockAlgodPendingTransaction({
                txId: txIds[0],
                status: 200,
                response: { 'confirmed-round': 5 },
            }),
        )

        const scope = {
            chainId: ALGORAND_CHAIN_ID,
            networkId: 'mainnet',
        } as const
        const ids = await algorandBroadcasterAdapter.submitAndAutoRefresh(
            scope,
            signed.map(bytes =>
                signedAlgorandTransactionFromBytes(bytes, scope),
            ),
        )

        expect(ids).toEqual([txIds[0]])
        expect(postedTo).toBe(
            new URL(
                getAlgorandChainConfig({
                    chainId: ALGORAND_CHAIN_ID,
                    networkId: 'mainnet',
                } as const).algodUrl,
            ).origin,
        )
        expect(postedTo).not.toBe(
            new URL(
                getAlgorandChainConfig({
                    chainId: ALGORAND_CHAIN_ID,
                    networkId: 'testnet',
                } as const).algodUrl,
            ).origin,
        )
    })

    test('rejects the wait when the node drops the transaction from its pool', async () => {
        server.use(
            mockAlgodStatus(),
            mockAlgodStatusAfterBlock(),
            mockAlgodPendingTransaction({
                txId: txIds[0],
                status: 200,
                response: { 'pool-error': 'transaction evicted' },
            }),
        )

        await expect(
            algorandBroadcasterAdapter.waitForConfirmation(scope, txIds),
        ).rejects.toThrow('transaction evicted')
    })

    test('tracks a group by its first transaction', async () => {
        server.use(
            mockAlgodStatus(),
            mockAlgodStatusAfterBlock(),
            mockAlgodPendingTransaction({
                txId: txIds[0],
                status: 200,
                response: { 'confirmed-round': 5 },
            }),
        )

        await expect(
            algorandBroadcasterAdapter.waitForConfirmation(scope, txIds),
        ).resolves.toBeUndefined()
    })
})
