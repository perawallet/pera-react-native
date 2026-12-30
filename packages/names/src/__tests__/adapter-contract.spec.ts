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
import { fixtureScope } from '@perawallet/wallet-core-chain-fixture/chain'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import { fixtureNameServiceAdapter } from '@perawallet/wallet-core-chain-fixture/names'
import { FIXTURE_NODE_URL } from '@perawallet/wallet-core-chain-fixture/node-client'
import type { NameServiceChainAdapter } from '../chain-adapter'
import { nameServiceContractTests } from './adapter-contract'

const ADDRESS = `fx${'a'.repeat(40)}`

let isReachable = true

const server = setupServer(
    http.get(`${FIXTURE_NODE_URL}/names/:name`, () =>
        isReachable
            ? HttpResponse.json({ address: ADDRESS })
            : new HttpResponse(null, { status: 500 }),
    ),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())

const addresses = {
    valid: [ADDRESS],
    invalid: [`fx${'a'.repeat(39)}`, 'not an address'],
}

nameServiceContractTests(() => fixtureNameServiceAdapter, {
    ...addresses,
    forwardResolution: {
        params: {
            name: 'alice.fx',
            address: ADDRESS,
            scope: fixtureScope(),
        },
        arrangeUnreachable: () => {
            isReachable = false
        },
        arrangeAbortable: () => {
            isReachable = true
        },
    },
})

nameServiceContractTests(
    () =>
        omitOptional<NameServiceChainAdapter>(
            fixtureNameServiceAdapter,
            'verifyForwardResolution',
        ),
    addresses,
)
