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

import { microAlgo } from '@algorandfoundation/algokit-utils'
import { describe, expect, it } from 'vitest'

import { pqSigningDigest } from '@perawallet/wallet-core-chain-algorand/blockchain/pq/quantumAdapter'

import { createQuantumAccount } from '../../harness/accounts'
import { buildTxn } from '../../harness/build'
import { createConformanceKeyStore } from '../../harness/keystore'

/**
 * the quantum signing preimage was `sha512_256(bytesToSign)`
 * instead of `bytesToSign()`. Every unit test passed — the bug only showed up
 * against a real `pqsig`-capable node, which verifies the Falcon signature
 * over `HashRep(message)` directly and does its own internal hashing.
 * Re-hashing first changes the message and gets `falcon verify failed`.
 */
describe('quantum signing conformance', () => {
    it('pins the exact preimage contract: pqSigningDigest is bytesToSign, not a digest of it', async () => {
        const keyStore = await createConformanceKeyStore()
        const account = await createQuantumAccount(keyStore)
        const txn = await buildTxn(composer => {
            composer.addPayment({
                sender: account.address,
                receiver: account.address,
                amount: microAlgo(0n),
            })
        })

        // `pqSigningDigest`'s body is literally `txn.bytesToSign()` (see
        // quantumAdapter.ts), so this equality is definitional, not a
        // regression check by itself — it pins the contract in the one place a
        // future edit to `pqSigningDigest` would have to touch. The quantum
        // transfer in `suites/chain.spec.ts` (byte-parity against algokey, then
        // node acceptance) is what actually catches a reintroduced pre-hash: it
        // passed every unit test and only a real node caught it.
        expect(pqSigningDigest(txn)).toEqual(txn.bytesToSign())
    })
})
