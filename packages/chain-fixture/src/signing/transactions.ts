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

import type { Nullable } from '@perawallet/wallet-core-shared'
import { InvalidSignableDataError } from '@perawallet/wallet-core-signing'
import type {
    ChainScope,
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import type { FixturePayload } from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import { buildFixtureTransaction, fixtureSummary } from '../transaction'

export const fixturePayloadOf = (
    transaction: UnsignedTransaction,
): FixturePayload => {
    const payload = transaction.payload as Nullable<Partial<FixturePayload>>
    if (
        transaction.scope.chainId !== FIXTURE_CHAIN_ID ||
        typeof payload?.signer !== 'string' ||
        typeof payload.body !== 'string'
    ) {
        throw new InvalidSignableDataError('not a fixturehex transaction')
    }
    return payload as FixturePayload
}

export const fixtureTransaction = (
    scope: ChainScope,
    signer: string,
    body: string,
): UnsignedTransaction =>
    buildFixtureTransaction(
        scope,
        { signer, body },
        fixtureSummary({ kind: 'transfer', direction: 'out', icon: 'send' }),
    )

export const unsignedFixtureTransaction = (
    transaction: UnsignedTransaction,
): SignedTransaction => ({
    scope: transaction.scope,
    id: '',
    bytes: new TextEncoder().encode(JSON.stringify(transaction.payload)),
    isPartiallySigned: true,
})
