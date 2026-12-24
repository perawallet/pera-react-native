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
    BalanceImpact,
    BalanceImpactCreatedAsset,
    BalanceImpactDelta,
} from '@perawallet/wallet-core-signing'
import type { AlgorandTransactionView } from '../blockchain'

/** Asset id used for the native ALGO balance in {@link BalanceImpact} deltas. */
export const ALGO_BALANCE_IMPACT_ASSET_ID = '0'

const toBig = (value: bigint | number | undefined): bigint => {
    if (typeof value === 'bigint') return value
    if (typeof value === 'number') return BigInt(Math.trunc(value))
    return 0n
}

/**
 * Net balance impact of a transaction group on the wallet's own accounts.
 *
 * Pure arithmetic over the decoded group — no metadata, prices, or network.
 * For each transfer it credits the receiver and debits the spender when that
 * party is one of `userAddresses`, then nets per asset. Fees are accumulated
 * separately (the design surfaces them as their own line, not folded into the
 * ALGO delta). Clawback debits the asset's `sender` (the clawback target), not
 * the transaction sender. Internal transfers (user → user) net to zero and
 * drop out.
 *
 * `userAddresses` should be the accounts whose impact we're computing —
 * typically the pipeline's signable addresses.
 */
export const computeBalanceImpact = (
    transactions: AlgorandTransactionView[],
    userAddresses: Set<string>,
): BalanceImpact => {
    const net = new Map<string, bigint>()
    let totalFeeMicroAlgos = 0n
    const closedAssets = new Set<string>()
    const createdAssets: BalanceImpactCreatedAsset[] = []
    let hasUntrackedReturn = false

    const move = (assetId: string, amount: bigint): void => {
        if (amount === 0n) return
        net.set(assetId, (net.get(assetId) ?? 0n) + amount)
    }

    for (const [index, tx] of transactions.entries()) {
        const sender = tx.sender
        const senderIsUser = !!sender && userAddresses.has(sender)

        // Fees are paid in ALGO by the transaction sender.
        if (senderIsUser) {
            totalFeeMicroAlgos += toBig(tx.fee)
        }

        const payment = tx.paymentTransaction
        if (payment) {
            const amount = toBig(payment.amount)
            if (senderIsUser) move(ALGO_BALANCE_IMPACT_ASSET_ID, -amount)
            if (payment.receiver && userAddresses.has(payment.receiver)) {
                move(ALGO_BALANCE_IMPACT_ASSET_ID, amount)
            }
            if (payment.closeRemainderTo && senderIsUser) {
                closedAssets.add(ALGO_BALANCE_IMPACT_ASSET_ID)
            }
        }

        const axfer = tx.assetTransferTransaction
        if (axfer) {
            const assetId = axfer.assetId.toString()
            const amount = toBig(axfer.amount)
            // Clawback pulls from the asset's `sender`; otherwise the holder
            // being debited is the transaction sender.
            const debited = axfer.sender ?? sender
            if (debited && userAddresses.has(debited)) move(assetId, -amount)
            if (axfer.receiver && userAddresses.has(axfer.receiver)) {
                move(assetId, amount)
            }
            if (axfer.closeTo && debited && userAddresses.has(debited)) {
                closedAssets.add(assetId)
            }
        }

        // A mint credits the creator with the whole supply. `assetId: 0` marks
        // a create (an update/destroy names the existing asset).
        const acfg = tx.assetConfigTransaction
        if (acfg && senderIsUser && toBig(acfg.assetId) === 0n) {
            createdAssets.push({
                key: `created-${index}`,
                name: acfg.params?.name,
                unitName: acfg.params?.unitName,
                total: toBig(acfg.params?.total),
                decimals: Number(acfg.params?.decimals ?? 0),
            })
        }

        // An app can credit the caller in its own state (a lending deposit, a
        // staking position) without sending anything back.
        if (tx.applicationTransaction && senderIsUser) hasUntrackedReturn = true
    }

    const deltas: BalanceImpactDelta[] = [...net.entries()]
        .filter(([, amount]) => amount !== 0n)
        .map(([assetId, amount]) => ({ assetId, amount }))

    return {
        deltas,
        totalFeeBaseUnits: totalFeeMicroAlgos,
        hasCloseRemainder: closedAssets.size > 0,
        closedAssetIds: [...closedAssets],
        createdAssets,
        hasUntrackedReturn,
    }
}
