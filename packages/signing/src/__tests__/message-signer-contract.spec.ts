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

import { expect, it } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { fixtureCodec } from '@perawallet/wallet-core-chain-contract/testing'
import {
    FIXTURE_CHAIN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureMessageSignerAdapter } from '@perawallet/wallet-core-chain-fixture/signing'
import { messageSignerContractTests } from './message-signer-contract'

const scope = fixtureScope('testnet')
const ADDRESS = `fx${'a'.repeat(40)}`

const account: WalletAccount = {
    id: 'fixture',
    name: 'fixture',
    custody: { kind: 'local', seed: null },
    chains: {
        [FIXTURE_CHAIN_ID]: { address: ADDRESS, keyPairId: 'fixture-key' },
    },
}

const request = (method: string, payload: unknown) => ({
    scope,
    method,
    signer: ADDRESS,
    payload,
})

messageSignerContractTests(() => fixtureMessageSignerAdapter, {
    scope,
    account,
    accounts: [account],
    requests: [
        request('arbitrary-data', { data: btoa('hello') }),
        request('auth-data', { authData: { data: btoa('sign in') } }),
    ],
    malformedRequest: request('arbitrary-data', { data: 7 }),
    unsupportedMethod: 'fixture-unknown',
    otherSigner: `fx${'b'.repeat(40)}`,
    sign: ({ payload }) => payload.slice().reverse(),
})

it('reads the address a message names as one the review shows', () => {
    const named = `fx${'c'.repeat(40)}`

    expect(fixtureCodec.isValid(named)).toBe(true)
    expect(
        fixtureMessageSignerAdapter.reviewedAddresses(
            request('arbitrary-data', { data: btoa(named) }),
        ),
    ).toEqual([{ address: named, role: 'recipient' }])
})
