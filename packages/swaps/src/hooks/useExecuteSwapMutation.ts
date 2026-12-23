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

import { useCallback } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    addressOn,
    getSignerFor,
    isMultisigAccount,
    useAccountsStore,
    useAddIncomingTokenMutation,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeviceIdLookup } from '@perawallet/wallet-core-device'
import { useSigningRequest } from '@perawallet/wallet-core-signing'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import {
    swapAdapterFor,
    SwapAccountUnsupportedError,
    SwapCosignUnsupportedError,
    type EnsureSwapReceivable,
} from '../chain-adapter'
import { swapFunnel } from '../analytics'
import { scopeOfSwapAsset } from '../api/router-ids'
import type { ExecuteSwapParams, ExecuteSwapResult } from '../execution'
import { readySwapOrderOptIns } from '../execution/optInSteps'
import type {
    SwapAsset,
    SwapQuote,
    SwapReportedTransaction,
    SwapTrackedOrder,
} from '../models'
import { useSwapHandoffStore, useSwapTrackingStore } from '../store'
import { useCreateSwapOrderMutation } from './useCreateSwapOrderMutation'
import { useReportSwapOrderMutation } from './useReportSwapOrderMutation'
import { useSwapAccount, useSwapSourceScope } from './useSwapScope'

export type ExecuteSwapVariables = Omit<
    ExecuteSwapParams,
    'account' | 'signer'
> & {
    /**
     * Readies the payout account when the order asks for an opt-in. Without
     * it, an order that asks for one is refused.
     */
    ensureReceivable?: EnsureSwapReceivable
}

// TanStack swaps a pending mutation's options on every render, so the account and scope travel in the variables.
type ExecuteSwapMutationVariables = ExecuteSwapVariables & {
    account: Nullable<WalletAccount>
    scope: Nullable<ChainScope>
}

const trackedAsset = (asset: SwapAsset) => ({
    ref: asset.ref,
    unitName: asset.unitName ?? null,
})

const toTrackedOrder = (
    quote: SwapQuote,
    orderId: string,
    now: number,
): SwapTrackedOrder => ({
    orderId,
    sourceScope: scopeOfSwapAsset(quote.request.sourceAsset),
    destinationScope: scopeOfSwapAsset(quote.request.destinationAsset),
    sourceAddress: quote.request.sourceAddress,
    destinationAddress: quote.request.destinationAddress,
    assetIn: trackedAsset(quote.assetIn),
    assetOut: trackedAsset(quote.assetOut),
    status: 'pending',
    createdAt: now,
    checkedAt: now,
})

export type UseExecuteSwapMutationResult = {
    mutateAsync: (variables: ExecuteSwapVariables) => Promise<ExecuteSwapResult>
    reset: () => void
}

/** Runs on the swap account's scope, so the scope and the signer can't disagree. */
export const useExecuteSwapMutation = (): UseExecuteSwapMutationResult => {
    const { addSignRequest } = useSigningRequest()
    const account = useSwapAccount()
    const scope = useSwapSourceScope(account)
    const deviceIdOf = useDeviceIdLookup()
    const registerHandoff = useSwapHandoffStore(s => s.registerHandoff)
    const trackOrder = useSwapTrackingStore(s => s.trackOrder)
    const removeTrackedOrder = useSwapTrackingStore(s => s.removeOrder)
    // Mutations rather than bare calls, so a failure reaches the app's
    // mutation-cache logging.
    const { mutateAsync: createOrderOnScope } = useCreateSwapOrderMutation()
    const { mutateAsync: reportOrderOnScope } = useReportSwapOrderMutation()
    const { addIncomingToken } = useAddIncomingTokenMutation()

    const { mutateAsync, reset } = useMutation<
        ExecuteSwapResult,
        Error,
        ExecuteSwapMutationVariables
    >({
        mutationFn: async ({
            account,
            scope,
            ensureReceivable,
            ...variables
        }) => {
            if (!account || !scope) {
                throw new SwapAccountUnsupportedError()
            }
            const adapter = swapAdapterFor(scope)
            if (isMultisigAccount(account) && !adapter.supportsCosignedSwaps) {
                throw new SwapCosignUnsupportedError(adapter.chainId)
            }
            const address = addressOn(account, scope)
            const signer = address
                ? getSignerFor(
                      address,
                      useAccountsStore.getState().accounts,
                      scope.chainId,
                  )
                : null
            // The opt-in's hashes go out with the order's one `sent` report,
            // not in a report of their own.
            let optInReported: SwapReportedTransaction[] = []
            const result = await adapter.executeSwap(
                { ...variables, account, signer },
                {
                    scope,
                    deviceId: deviceIdOf(deploymentOf(scope)),
                    addSignRequest,
                    // The source chain only ever sees an order whose payout
                    // account can already hold the asset.
                    createOrder: async quoteId => {
                        const order = await createOrderOnScope({
                            quoteId,
                            scope,
                        })
                        try {
                            const readied = await readySwapOrderOptIns({
                                order,
                                destinationScope: scopeOfSwapAsset(
                                    variables.quote.request.destinationAsset,
                                ),
                                ensureReceivable,
                                isCancelled: variables.isCancelled,
                            })
                            optInReported = readied.reported
                            return readied.order
                        } catch (error) {
                            void reportOrderOnScope({
                                orderId: order.orderId,
                                report: { status: 'cancelled' },
                                scope,
                            }).catch(() => {
                                logger.warn(
                                    'Failed to report swap cancellation to backend',
                                )
                            })
                            throw error
                        }
                    },
                    reportOrder: ({ orderId, report }) =>
                        reportOrderOnScope({
                            orderId,
                            report:
                                report.status === 'sent'
                                    ? {
                                          ...report,
                                          transactions: [
                                              ...optInReported,
                                              ...report.transactions,
                                          ],
                                      }
                                    : report,
                            scope,
                        }),
                    registerHandoff: record => {
                        registerHandoff(record)
                        // Nothing follows a co-signed cross-chain payout.
                        if (variables.quote.routeKind === 'cross-chain') return
                        swapFunnel.expectLater(
                            record.swapIdStr,
                            variables.quote,
                        )
                    },
                    // Only an order paid out after the broadcast outlives it: a
                    // cross-chain one, or a deposit the provider swaps itself.
                    onOrderSubmitting: (orderId, options) => {
                        swapFunnel.signed()
                        if (
                            variables.quote.routeKind !== 'cross-chain' &&
                            !options?.isPaidOutLater
                        ) {
                            return
                        }
                        trackOrder(
                            toTrackedOrder(
                                variables.quote,
                                orderId,
                                Date.now(),
                            ),
                        )
                        swapFunnel.expectLater(orderId, variables.quote)
                    },
                    onOrderRejected: removeTrackedOrder,
                },
            )
            // Not awaited: the swap is done once broadcast, and a cross-chain
            // payout may land an hour later.
            if (result.kind === 'success') {
                const { destinationAsset, destinationAddress } =
                    variables.quote.request
                void addIncomingToken({
                    accountAddress: destinationAddress,
                    scope: scopeOfSwapAsset(destinationAsset),
                    assetId: destinationAsset.assetId,
                })
            }
            return result
        },
        // A retry would re-sign and re-broadcast a group the user approved once.
        retry: false,
        throwOnError: false,
    })

    const executeSwap = useCallback(
        (variables: ExecuteSwapVariables) =>
            mutateAsync({ ...variables, account, scope }),
        [mutateAsync, account, scope],
    )

    return { mutateAsync: executeSwap, reset }
}
