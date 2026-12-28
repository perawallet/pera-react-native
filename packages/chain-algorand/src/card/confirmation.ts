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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { SubmissionError } from '@perawallet/wallet-core-signing'
import { toAlgodError, waitForTransactionConfirmation } from '../blockchain'
import { algorandNetworkOf } from '../network-id'
import { cardAlgorandClient } from './client'

// algosdk's waitForConfirmation throws a plain Error for a pool error; only the
// text sets it apart from a failed status read or running out of rounds.
const isPoolRejection = (error: unknown): boolean =>
    error instanceof Error && error.message.startsWith('Transaction Rejected:')

/** Rejects with a `rejected-by-node` SubmissionError only when it can't land any more. */
export const awaitCardConfirmation = async (
    scope: ChainScope,
    txId: string,
): Promise<void> => {
    try {
        await waitForTransactionConfirmation(
            cardAlgorandClient(algorandNetworkOf(scope)).client.algod,
            txId,
        )
    } catch (error) {
        if (isPoolRejection(error)) {
            throw new SubmissionError(
                [txId],
                'rejected-by-node',
                toAlgodError(error),
            )
        }
        throw error
    }
}
