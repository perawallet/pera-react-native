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
import {
    fetchOnChainAccountState,
    insertAssetHolding,
} from '@perawallet/wallet-core-accounts'
import { fetchAndPersistAssets } from '@perawallet/wallet-core-assets'
import {
    DatabaseClearedError,
    openDatabaseSession,
} from '@perawallet/wallet-core-database'
import {
    assertOnline,
    formatCurrency,
    microAlgosToAlgos,
    toBigInt,
} from '@perawallet/wallet-core-shared'
import {
    AlreadyOptedInError,
    InsufficientBalanceForOptInError,
} from '../errors'
import { sendFlowChainAdapters, sendFlowFeatureFor } from '../chain-adapter'
import { holdingReserveOf } from '../transfer-adapter'
import { useAssetHoldingMutation } from './useAssetHoldingMutation'

import type { Nullable } from '@perawallet/wallet-core-shared'

type AssetOptInParams = {
    sender: string
    assetId: bigint
    /** The fee the user approved in native base units. */
    maxFee?: bigint
}

type UseAssetOptInMutationResult = {
    optIn: (params: AssetOptInParams) => Promise<{ txIds: string[] }>
    isLoading: boolean
    isError: boolean
    error: Nullable<Error>
}

const SOURCE = {
    name: 'asset-opt-in',
    description: 'Opt in to an asset',
}

// `shortfall` is in base units. minPrecision 0 trims trailing zeros, so 0.1
// ALGO reads "0.1", not "0.100000".
const formatAlgoShortfall = (shortfall: bigint): string =>
    formatCurrency(microAlgosToAlgos(shortfall), 6, 'ALGO', undefined, false, 0)

export const useAssetOptInMutation = (
    scope: ChainScope,
): UseAssetOptInMutationResult => {
    const { mutateAsync, isLoading, isError, error } =
        useAssetHoldingMutation<AssetOptInParams>({
            scope,
            source: SOURCE,
            run: async (
                { sender, assetId, maxFee },
                { scope, assignFees, submit },
            ) => {
                assertOnline()
                const session = openDatabaseSession()

                const accountState = await fetchOnChainAccountState(
                    sender,
                    scope,
                )
                const assetIdString = String(assetId)
                const isOptedIn = accountState.holdings.some(
                    holding => holding.assetId === assetIdString,
                )
                if (isOptedIn) {
                    throw new AlreadyOptedInError()
                }

                const unsignedTxs = await assignFees(
                    await sendFlowFeatureFor(
                        scope,
                        'assetHolding',
                    ).buildOptInTxs({
                        scope,
                        sender,
                        assetId,
                        ...(maxFee === undefined
                            ? {}
                            : { allowFeeReview: true }),
                    }),
                )

                // Check against the fee actually being submitted: reading it
                // back off the built group is what keeps a quantum sender's
                // higher fee from passing a check that algod then fails.
                const { transactionFee } = sendFlowChainAdapters.get(
                    scope.chainId,
                )
                const feeTotal = unsignedTxs.reduce(
                    (total, txn) => total + toBigInt(transactionFee(txn)),
                    0n,
                )
                const balance = toBigInt(accountState.nativeBalanceBaseUnits)
                const balanceNeeded =
                    toBigInt(accountState.reserveBalance) +
                    toBigInt(holdingReserveOf(scope)) +
                    feeTotal
                if (balance < balanceNeeded) {
                    throw new InsufficientBalanceForOptInError(
                        formatAlgoShortfall(balanceNeeded - balance),
                    )
                }

                const { txIds } = await submit(
                    unsignedTxs,
                    maxFee !== undefined && feeTotal > maxFee,
                )

                // Persist the holding and the asset's metadata before the
                // invalidation, so the UI resolves the asset on its next
                // render instead of waiting for the next sync poll.
                try {
                    await session.write(() =>
                        insertAssetHolding({
                            accountAddress: sender,
                            assetId: assetIdString,
                            scope,
                        }),
                    )
                    session.assertOpen()
                    await fetchAndPersistAssets([assetIdString], scope)
                } catch (error) {
                    // The opt-in is already sent, so a wipe can't fail it.
                    if (!(error instanceof DatabaseClearedError)) throw error
                }

                return { txIds, sender }
            },
        })

    return {
        optIn: mutateAsync,
        isLoading,
        isError,
        error,
    }
}

export {
    AlreadyOptedInError,
    InsufficientBalanceForOptInError,
} from '../errors'
export type { AssetOptInParams, UseAssetOptInMutationResult }
