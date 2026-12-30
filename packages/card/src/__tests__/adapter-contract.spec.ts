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

// @vitest-environment jsdom

import { afterAll, afterEach, beforeAll } from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { fixtureCardAdapter } from '@perawallet/wallet-core-chain-fixture/card'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { FIXTURE_NODE_URL } from '@perawallet/wallet-core-chain-fixture/node-client'
import { cardContractTests } from './adapter-contract'

const SCOPE = fixtureScope('testnet')

const fixtureAccount = (
    address: string,
    custody: 'local' | 'watch',
): WalletAccount =>
    ({
        chains: { [FIXTURE_CHAIN_ID]: { address } },
        custody: { kind: custody },
    }) as unknown as WalletAccount

const account = fixtureAccount('FUNDING', 'local')

let isAutoDrawOn = false
let submissions = 0
let isCardOnChain = false

const missing = () => new HttpResponse(null, { status: 404 })

const server = setupServer(
    http.get(`${FIXTURE_NODE_URL}/accounts/:address/auto-draw`, () =>
        HttpResponse.json({ isEnabled: isAutoDrawOn }),
    ),
    http.get(`${FIXTURE_NODE_URL}/cards/:card`, () =>
        isCardOnChain ? HttpResponse.json({ owner: 'OWNER' }) : missing(),
    ),
    http.get(`${FIXTURE_NODE_URL}/accounts/:address`, missing),
    http.post(`${FIXTURE_NODE_URL}/transactions`, () => {
        submissions += 1
        return HttpResponse.json({ ids: ['TX1'] })
    }),
)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

cardContractTests(() => fixtureCardAdapter, {
    scope: SCOPE,
    unconfiguredScope: fixtureScope('betanet'),
    delegationApproval: {
        address: 'FUNDING',
        currency: 'usdc',
        txId: 'TX1',
        signData: { data: 'ZGF0YQ==', authenticatorData: 'YXV0aA==' },
        signature: 'c2ln',
        token: 'tok',
    },
    balance: {
        address: 'FUNDING',
        assetId: FIXTURE_TOKEN_ID,
        arrangeNoHolding: () => {},
    },
    deposit: {
        params: { sender: 'FUNDING', cardAddress: 'CARD', amount: 1n },
        arrangeBuild: () => {},
    },
    withdrawal: {
        params: {
            scope: SCOPE,
            sender: 'FUNDING',
            cardAddress: 'CARD',
            amount: 1n,
        },
        arrangeBuild: () => {},
    },
    eligibility: {
        account,
        ineligibleAccount: fixtureAccount('WATCHED', 'watch'),
    },
    insufficientBalanceError: Object.assign(new Error('insufficient'), {
        status: 400,
        code: 'insufficient-balance',
    }),
    ownLegNetwork: 'fixturehex',
    foreignLegNetwork: 'other',
    autoDraw: {
        account,
        address: 'FUNDING',
        cardAddress: 'CARD',
        arrangeState: enabled => {
            isAutoDrawOn = enabled
        },
        submissions: () => submissions,
    },
    cardOwner: {
        wallet: { address: 'CARD', network: 'fixturehex' },
        ownerAddress: 'OWNER',
        arrangeOwner: isCard => {
            isCardOnChain = isCard
        },
    },
})
