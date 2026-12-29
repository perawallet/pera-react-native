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

import { beforeAll, describe, expect, it } from 'vitest'

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    buildOptInTxs,
    buildOptOutGroups,
    buildTransferTxs,
} from '@perawallet/wallet-core-chain-algorand/transactions/builders'

import {
    createAlgo25Account,
    fundAccount,
    type ConformanceAccount,
} from '../../harness/accounts'
import type { TxnIntent } from '../../harness/assert/intent'
import { expectConformant } from '../../harness/assert/roundTrip'
import {
    createTestAsset,
    onlyTxn,
    signGroupWithKeystore,
    signWithKeystore,
    submitAndConfirm,
} from '../../harness/build'
import { balanceOf, getConformanceClient } from '../../harness/client'
import {
    createConformanceKeyStore,
    type ConformanceKeyStore,
} from '../../harness/keystore'
import { localNetScope } from '../../harness/scope'

const holdingOf = async (
    address: string,
    assetId: bigint,
): Promise<bigint | undefined> => {
    const info = await getConformanceClient()
        .client.algod.accountInformation(address)
        .do()
    return info.assets?.find(asset => asset.assetId === assetId)?.amount
}

// The units the 'transfers' case sends the holder, and the exact amount the
// 'opts out' case asserts before it returns them — not just presence. These three
// cases run as a chain against one holder (opt-in, transfer, opt-out), and a
// filtered `-t` run that skips 'transfers' would otherwise leave the holder's
// balance at its post-opt-in 0n, which a mere `!== undefined` guard would
// accept and then assert vacuously true (0n === 0n) on both sides of the
// close-out. Pinning the expected value turns that into a loud failure.
const TRANSFER_AMOUNT = 400n

// Built by the app's send-flow builders, the ones the opt-in, opt-out and send
// hooks reach through the chain adapter.
describe('asset transfer construction conformance', () => {
    let scope: ChainScope
    let keyStore: ConformanceKeyStore
    let creator: ConformanceAccount
    let holder: ConformanceAccount
    let assetId: bigint

    beforeAll(async () => {
        scope = await localNetScope()
        keyStore = await createConformanceKeyStore()
        creator = await createAlgo25Account(keyStore)
        holder = await createAlgo25Account(keyStore)
        await fundAccount(creator.address, 10_000_000n)
        await fundAccount(holder.address, 10_000_000n)

        assetId = await createTestAsset(keyStore, creator, {
            total: 1000n,
            decimals: 0,
            unitName: 'CONF',
            assetName: 'conformance asset',
        })
    })

    it('opts in: the holding appears with a zero balance', async () => {
        expect(await holdingOf(holder.address, assetId)).toBeUndefined()

        const senderBalanceBefore = await balanceOf(holder.address)
        const txn = onlyTxn(
            await buildOptInTxs({
                scope,
                sender: holder.address,
                assetId: assetId.toString(),
            }),
        )
        const signedBytes = await signWithKeystore(keyStore, holder, txn)
        const { txId } = await submitAndConfirm(signedBytes)

        const intent: TxnIntent = {
            type: 'axfer',
            sender: holder.address,
            receiver: holder.address,
            assetId,
            amount: 0n,
            fee: txn.fee,
        }

        await expectConformant({
            intent,
            signedBytes,
            txId,
            senderBalanceBefore,
        })
        expect(await holdingOf(holder.address, assetId)).toBe(0n)
    })

    it('transfers units from the creator to the opted-in holder', async () => {
        const amount = TRANSFER_AMOUNT
        const senderBalanceBefore = await balanceOf(creator.address)

        const txn = onlyTxn(
            await buildTransferTxs({
                scope,
                sender: creator.address,
                receiver: holder.address,
                assetId: assetId.toString(),
                amount,
            }),
        )
        const signedBytes = await signWithKeystore(keyStore, creator, txn)
        const { txId } = await submitAndConfirm(signedBytes)

        const intent: TxnIntent = {
            type: 'axfer',
            sender: creator.address,
            receiver: holder.address,
            assetId,
            amount,
            fee: txn.fee,
        }

        await expectConformant({
            intent,
            signedBytes,
            txId,
            senderBalanceBefore,
        })
        expect(await holdingOf(holder.address, assetId)).toBe(amount)
    })

    it('opts out only once the holding is empty', async () => {
        const remaining = await holdingOf(holder.address, assetId)
        if (remaining !== TRANSFER_AMOUNT) {
            throw new Error(
                `holder's holding is ${remaining}, expected the ${TRANSFER_AMOUNT} the 'transfers' case establishes — run the whole file, not a filtered subset`,
            )
        }
        const creatorHoldingBefore = await holdingOf(creator.address, assetId)
        if (creatorHoldingBefore === undefined) {
            throw new Error('creator has no holding to receive the units back')
        }
        const buildOptOut = async () =>
            onlyTxn(
                (
                    await buildOptOutGroups({
                        scope,
                        optOuts: [
                            {
                                sender: holder.address,
                                assetId: assetId.toString(),
                            },
                        ],
                    })
                ).flat(),
            )

        const early = await signWithKeystore(
            keyStore,
            holder,
            await buildOptOut(),
        )
        await expect(submitAndConfirm(early)).rejects.toThrow(
            /not zero \(400\) after closing/,
        )
        expect(await holdingOf(holder.address, assetId)).toBe(remaining)

        const giveBack = onlyTxn(
            await buildTransferTxs({
                scope,
                sender: holder.address,
                receiver: creator.address,
                assetId: assetId.toString(),
                amount: remaining,
            }),
        )
        await submitAndConfirm(
            await signWithKeystore(keyStore, holder, giveBack),
        )

        const senderBalanceBefore = await balanceOf(holder.address)
        const txn = await buildOptOut()
        const signedBytes = await signWithKeystore(keyStore, holder, txn)
        const { txId } = await submitAndConfirm(signedBytes)

        const intent: TxnIntent = {
            type: 'axfer',
            sender: holder.address,
            receiver: holder.address,
            assetId,
            amount: 0n,
            assetCloseTo: holder.address,
            fee: txn.fee,
        }

        await expectConformant({
            intent,
            signedBytes,
            txId,
            senderBalanceBefore,
        })
        expect(await holdingOf(holder.address, assetId)).toBeUndefined()
        expect(await holdingOf(creator.address, assetId)).toBe(
            creatorHoldingBefore + remaining,
        )
    })
})

describe('multi-asset opt-out construction conformance', () => {
    let scope: ChainScope
    let keyStore: ConformanceKeyStore
    let creator: ConformanceAccount
    let holder: ConformanceAccount
    let assetIds: bigint[]

    beforeAll(async () => {
        scope = await localNetScope()
        keyStore = await createConformanceKeyStore()
        creator = await createAlgo25Account(keyStore)
        holder = await createAlgo25Account(keyStore)
        await fundAccount(creator.address, 10_000_000n)
        await fundAccount(holder.address, 10_000_000n)

        assetIds = [
            await createTestAsset(keyStore, creator, { unitName: 'OUTA' }),
            await createTestAsset(keyStore, creator, { unitName: 'OUTB' }),
        ]
        for (const assetId of assetIds) {
            const optIn = onlyTxn(
                await buildOptInTxs({
                    scope,
                    sender: holder.address,
                    assetId: assetId.toString(),
                }),
            )
            await submitAndConfirm(
                await signWithKeystore(keyStore, holder, optIn),
            )
        }
    })

    it('removes every holding in one atomic group', async () => {
        for (const assetId of assetIds) {
            expect(await holdingOf(holder.address, assetId)).toBe(0n)
        }

        const groups = await buildOptOutGroups({
            scope,
            optOuts: assetIds.map(assetId => ({
                sender: holder.address,
                assetId: assetId.toString(),
            })),
        })
        expect(groups).toHaveLength(1)
        const txns = groups[0]
        expect(txns).toHaveLength(assetIds.length)

        const holderBalanceBefore = await balanceOf(holder.address)
        const signed = await signGroupWithKeystore(keyStore, holder, txns)
        const { txIds } = await submitAndConfirm(signed)

        for (const [index, assetId] of assetIds.entries()) {
            await expectConformant({
                intent: {
                    type: 'axfer',
                    sender: holder.address,
                    receiver: holder.address,
                    assetId,
                    amount: 0n,
                    assetCloseTo: holder.address,
                    fee: txns[index].fee,
                    groupSize: assetIds.length,
                },
                signedBytes: signed[index],
                txId: txIds[index],
            })
            expect(await holdingOf(holder.address, assetId)).toBeUndefined()
        }
        const totalFee = txns.reduce((sum, txn) => sum + txn.fee, 0n)
        expect(await balanceOf(holder.address)).toBe(
            holderBalanceBefore - totalFee,
        )
    })
})
