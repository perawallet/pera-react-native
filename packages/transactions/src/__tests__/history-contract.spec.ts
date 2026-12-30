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

import { afterAll, beforeAll } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import {
    FIXTURE_NODE_URL,
    type FixtureNodePage,
    type FixtureNodeTransaction,
} from '@perawallet/wallet-core-chain-fixture/node-client'
import { fixtureHistoryAdapter } from '@perawallet/wallet-core-chain-fixture/transactions'
import { historyContractTests } from './history-contract'

const ADDRESS = `fx${'a'.repeat(40)}`
const OTHER = `fx${'b'.repeat(40)}`

const sent = (id: string): FixtureNodeTransaction => ({
    id,
    from: ADDRESS,
    to: OTHER,
    assetId: FIXTURE_NATIVE_ASSET_ID,
    amount: '5',
    fee: '1000',
    timestamp: 1_700_000_000_000,
})

let pages: Record<string, FixtureNodePage> = {}

const server = setupServer(
    http.get(
        `${FIXTURE_NODE_URL}/accounts/:address/transactions`,
        ({ request }) =>
            HttpResponse.json(
                pages[
                    new URL(request.url).searchParams.get('cursor') ?? 'first'
                ],
            ),
    ),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())

historyContractTests(() => fixtureHistoryAdapter, {
    scope: fixtureScope(),
    address: ADDRESS,
    nativeAsset: {
        chainId: FIXTURE_CHAIN_ID,
        assetId: FIXTURE_NATIVE_ASSET_ID,
    },
    arrangeTwoPages: () => {
        pages = {
            first: { transactions: [sent('TX1')], next: 'second' },
            second: { transactions: [sent('TX2')] },
        }
    },
    arrangeEmpty: () => {
        pages = { first: { transactions: [] } }
    },
})
