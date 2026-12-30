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
import algosdk from 'algosdk'
import { describe, expect, it, vi } from 'vitest'

import { createLocalKeyStrategy } from '@perawallet/wallet-core-chain-algorand/signing/local-key/createLocalKeyStrategy'
import { signUnsignedTransactionsWithLocalKey } from '@perawallet/wallet-core-chain-algorand/signing/signedTransactions'
import { toUnsignedAlgorandTransactions } from '@perawallet/wallet-core-chain-algorand/signing/unsignedTransaction'
import type { AnalyzedSignableGroup } from '@perawallet/wallet-core-signing/pipeline/types'

import { createAlgo25Account, fundAccount } from '../../harness/accounts'
import { expectConformant } from '../../harness/assert/roundTrip'
import {
    buildTxn,
    localKeySigningDeps,
    submitAndConfirm,
} from '../../harness/build'
import { balanceOf } from '../../harness/client'
import { createConformanceKeyStore } from '../../harness/keystore'
import { localNetScope } from '../../harness/scope'

// Byte parity with algokey for a plain spend is checked in `suites/chain.spec.ts`.
describe('ed25519 signing conformance', () => {
    /**
     * One layer up from the signer: `createLocalKeyStrategy` is what the
     * signing machine actually invokes, and it owns the account-capability
     * gate, the progress callbacks, and the `signers[].signatures` payload the
     * multisig propose/cosign backend consumes. Its own tests inject a fake
     * signer, so the base64 signatures it reports have never been checked
     * against bytes a node accepted.
     */
    it('signs through the app strategy, and the node accepts what the strategy produced', async () => {
        const keyStore = await createConformanceKeyStore()
        const sender = await createAlgo25Account(keyStore)
        const receiver = await createAlgo25Account(keyStore)
        await fundAccount(sender.address, 2_000_000n)
        await fundAccount(receiver.address, 500_000n)

        const amount = 175_000n
        const txn = await buildTxn(composer => {
            composer.addPayment({
                sender: sender.address,
                receiver: receiver.address,
                amount: microAlgo(amount),
            })
        })

        const onProgress = vi.fn()
        const scope = await localNetScope()
        const strategy = createLocalKeyStrategy({
            signTransactions: (txnGroup, indexesToSign, account) =>
                signUnsignedTransactionsWithLocalKey(
                    localKeySigningDeps(keyStore),
                    txnGroup,
                    indexesToSign,
                    account,
                ),
            signArbitraryData: () => {
                throw new Error('not exercised by this test')
            },
            signAuthData: () => {
                throw new Error('not exercised by this test')
            },
            scope,
        })

        expect(strategy.canSign(sender.walletAccount)).toBe(true)

        const group: AnalyzedSignableGroup = {
            signerAddress: sender.address,
            source: { type: 'walletconnect' },
            data: {
                type: 'transactions',
                transactions: toUnsignedAlgorandTransactions([txn], scope),
                chainData: { algorand: { indicesToSign: [0] } },
            },
            originalIndices: [0],
            analysis: {
                totalFees: txn.fee,
                warnings: [],
                signableAddresses: [sender.address],
                riskLevel: 'low',
            },
        }

        const result = await strategy.sign(group, sender.walletAccount, {
            onProgress,
        })

        expect(onProgress).toHaveBeenLastCalledWith(1, 1)

        if (result.signedData.type !== 'transactions') {
            throw new Error('the strategy returned no signed transactions')
        }
        const signedBytes = result.signedData.signed[0].bytes
        const signedTxn = algosdk.decodeSignedTransaction(signedBytes)
        if (!signedTxn.sig) {
            throw new Error('the strategy returned an unsigned transaction')
        }

        // The base64 the strategy hands the backend must be the signature in
        // the bytes it produced, not a re-derivation of it.
        const [signerInfo] = result.signers
        expect(signerInfo.signatures).toEqual([
            Buffer.from(signedTxn.sig).toString('base64'),
        ])

        const senderBalanceBefore = await balanceOf(sender.address)
        const { txId } = await submitAndConfirm(signedBytes)

        await expectConformant({
            intent: {
                type: 'pay',
                sender: sender.address,
                receiver: receiver.address,
                amount,
                fee: txn.fee,
            },
            signedBytes,
            txId,
            senderBalanceBefore,
        })
    })
})
