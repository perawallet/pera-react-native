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
    i18nKey,
    type ChainScope,
    type TransactionSummary,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from './chain'

/** Base units of the native asset. */
export const FIXTURE_MIN_FEE = 1000

export type FixtureTransferPayload = {
    signer: string
    body: string
    assetId?: string
    /** Base units. */
    amount?: string
    /** Base units of the native asset. */
    fee?: string
    cosigners?: string[]
}

export const fixtureSummary = (
    summary: Omit<TransactionSummary, 'title'>,
): TransactionSummary => ({
    ...summary,
    title: { key: i18nKey('errors.general.title') },
})

export const buildFixtureTransaction = (
    scope: ChainScope,
    payload: FixtureTransferPayload,
    summary: TransactionSummary,
): UnsignedTransaction => {
    assertFixtureScope(scope)
    return {
        scope,
        payload,
        summary,
        chainData: { family: 'fixture' },
    }
}

export const assetRefOf = (assetId: string) => ({
    chainId: FIXTURE_CHAIN_ID,
    assetId,
})
