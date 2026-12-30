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

import type {
    Signature,
    SignedTransaction,
    SigningRequest,
    UnsignedTransaction,
} from '../models/domain'
import type { ChainId } from '../models/identity'
import { createChainAdapterRegistry } from '../registry'

/**
 * How a chain gets one of its transactions signed: the signatures it needs,
 * then the transaction they complete. Only the planner reads `payload`, so it
 * is the trust boundary for one a dApp sent.
 */
export interface TransactionPlanner {
    readonly chainId: ChainId
    /**
     * One request per signature the transaction still misses, numbered from 0. A
     * slot that already carries one isn't planned, so a fully signed
     * transaction plans nothing. Throws for another chain's transaction or a
     * payload it can't read.
     */
    plan(transaction: UnsignedTransaction): SigningRequest[]
    /**
     * Adds `signatures` to the ones the transaction carries, which stay byte for
     * byte. Throws for no signatures, two for one request, or one that isn't
     * from its planned signer in its planned scheme. When signatures fall short,
     * a chain that can sign in parts leaves those slots empty and marks the
     * result `isPartiallySigned`, and any other chain throws. May verify them
     * first, so it can answer asynchronously.
     */
    assemble(
        transaction: UnsignedTransaction,
        signatures: Signature[],
    ): SignedTransaction | Promise<SignedTransaction>
}

export const transactionPlanners =
    createChainAdapterRegistry<TransactionPlanner>('transactionPlanner')
