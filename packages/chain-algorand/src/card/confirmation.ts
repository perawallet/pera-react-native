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
import { waitForTransactionConfirmation } from '../blockchain'
import { algorandNetworkOf } from '../network-id'
import { cardAlgorandClient } from './client'

/**
 * Resolves once the transaction is in a block. A rejection, a pool error
 * included, leaves the outcome unknown: it can still land until lastValid.
 */
export const awaitCardConfirmation = async (
    scope: ChainScope,
    txId: string,
): Promise<void> => {
    await waitForTransactionConfirmation(
        cardAlgorandClient(algorandNetworkOf(scope)).client.algod,
        txId,
    )
}
