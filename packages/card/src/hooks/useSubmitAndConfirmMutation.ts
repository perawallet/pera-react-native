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

import { useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import type {
    ChainScope,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    AppError,
    ErrorCategory,
    logger,
    toError,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getOpenSubmissionAttempts,
    getSubmissionAttemptsByTxIds,
    reconcileOpenSubmissions,
    resolveSubmissionAttempt,
    STALE_OPEN_ATTEMPT_MS,
    SubmissionError,
    useSignAndSubmitGroup,
    type IntentKey,
    type SignAndSubmitGroupParams,
} from '@perawallet/wallet-core-signing'
import { cardAdapterFor } from '../chain-adapter'

export type CardSubmitAction =
    | 'deposit'
    | 'withdraw-request'
    | 'withdraw-complete'
    | 'withdraw-cancel'

export type SubmitAndConfirmParams = {
    sender: string
    action: CardSubmitAction
    /** Base units; tells a retry of the same transfer from a new one. */
    amount?: bigint
    /** Runs only once no earlier attempt can still land. */
    buildTransactions: () => Promise<UnsignedTransaction[]>
    source: SignAndSubmitGroupParams['source']
}

type UnconfirmedAttempt = {
    txIds: string[]
    baseUnits: Optional<string>
    /** The node accepted it; false when the submit got no answer. */
    wasAccepted: boolean
}

const CONFIRMATION_UNKNOWN_CODE = 'confirmation_unknown'
const SUBMIT_UNANSWERED_CODE = 'submit_unanswered'

/** Nothing was sent: an earlier transaction of the same kind may still land. */
export class CardEarlierTransactionPendingError extends AppError {
    constructor() {
        super('An earlier card transaction is still unconfirmed', {
            category: ErrorCategory.TRANSACTIONS,
        })
        this.name = 'CardEarlierTransactionPendingError'
    }
}

export const isCardRejectedByNode = (error: unknown): boolean =>
    error instanceof SubmissionError &&
    error.classification === 'rejected-by-node'

/** The transaction may be on chain, so it must be neither called failed nor sent again. */
export const isCardOutcomeUnknown = (
    error: unknown,
): error is SubmissionError =>
    error instanceof SubmissionError &&
    error.classification === 'unknown-outcome'

/** Narrower than `isCardOutcomeUnknown`: false when the submit itself got no answer. */
export const isCardConfirmationPending = (error: unknown): boolean =>
    isCardOutcomeUnknown(error) &&
    error.nodeError.code === CONFIRMATION_UNKNOWN_CODE

export const cardUnconfirmedError = ({
    txIds,
    wasAccepted,
}: Omit<UnconfirmedAttempt, 'baseUnits'>): SubmissionError =>
    new SubmissionError(
        txIds,
        'unknown-outcome',
        Object.assign(new Error('Transaction not confirmed yet'), {
            code: wasAccepted
                ? CONFIRMATION_UNKNOWN_CODE
                : SUBMIT_UNANSWERED_CODE,
        }),
        { isUnanswered: !wasAccepted },
    )

const findOpenAttempt = async (
    scope: ChainScope,
    sender: string,
    action: CardSubmitAction,
): Promise<Optional<UnconfirmedAttempt>> => {
    const attempts = await getOpenSubmissionAttempts({
        scope,
        sender,
        flows: ['sign-and-submit'],
        unevaluatableBefore: Date.now() - STALE_OPEN_ATTEMPT_MS,
    })
    for (const { txIds, intentKey } of attempts) {
        if (intentKey?.kind === 'card' && intentKey.action === action) {
            return {
                txIds,
                baseUnits: intentKey.baseUnits,
                // The row is written before the submit, so it proves nothing.
                wasAccepted: false,
            }
        }
    }
    return undefined
}

// A row left open here would make the next identical transfer look like a retry.
const settleLedger = async (
    scope: ChainScope,
    txIds: string[],
    status: 'confirmed' | 'failed',
): Promise<void> => {
    try {
        const attempts = await getSubmissionAttemptsByTxIds({ scope, txIds })
        await Promise.all(
            attempts.map(({ id }) => resolveSubmissionAttempt({ id, status })),
        )
    } catch (error) {
        logger.warn('Card submission ledger update failed', { error })
    }
}

/** Rejects only when the chain refused the group. */
const awaitLanding = async (
    scope: ChainScope,
    txIds: string[],
): Promise<'confirmed' | 'unknown'> => {
    try {
        await cardAdapterFor(scope).awaitConfirmation(scope, txIds[0])
    } catch (error) {
        if (isCardRejectedByNode(error)) {
            await settleLedger(scope, txIds, 'failed')
            throw error
        }
        logger.warn('Card transaction confirmation unknown', { error, txIds })
        return 'unknown'
    }
    await settleLedger(scope, txIds, 'confirmed')
    return 'confirmed'
}

const recheckAttempt = async (
    scope: ChainScope,
    txIds: string[],
): Promise<'confirmed' | 'failed' | 'unknown'> => {
    try {
        await reconcileOpenSubmissions(scope.chainId)
        const [settled] = await getSubmissionAttemptsByTxIds({
            scope,
            txIds,
            statuses: ['confirmed', 'failed', 'replaced'],
        })
        if (settled) {
            return settled.status === 'confirmed' ? 'confirmed' : 'failed'
        }
    } catch (error) {
        logger.warn('Card transaction recheck failed', { error, txIds })
        return 'unknown'
    }
    try {
        return await awaitLanding(scope, txIds)
    } catch {
        return 'failed'
    }
}

/**
 * Signs and submits like `useSignAndSubmitGroup`, then holds until the group
 * is in a block. The card flows invalidate chain-backed queries (escrow
 * balance, pending withdrawal box) right after submitting, and those reads
 * only change once the transaction has landed.
 *
 * Rejects with an `unknown-outcome` `SubmissionError` when the group was sent
 * but not seen to land. Running the same action again settles that group
 * first, and sends a new one only once the old one can't be mistaken for it.
 * A different amount meanwhile rejects with `CardEarlierTransactionPendingError`.
 */
export const useSubmitAndConfirmMutation = (scope: ChainScope) => {
    const { submit } = useSignAndSubmitGroup()
    // The ledger alone can't recognise a retry: background sync may have
    // settled the row since the user was told the outcome is unknown.
    const unconfirmedRef = useRef(new Map<string, UnconfirmedAttempt>())

    return useMutation<{ txIds: string[] }, Error, SubmitAndConfirmParams>({
        mutationFn: async ({
            sender,
            action,
            amount,
            buildTransactions,
            source,
        }) => {
            const unconfirmed = unconfirmedRef.current
            const baseUnits = amount?.toString()
            const key = `${sender}:${action}`
            const remember = (attempt: UnconfirmedAttempt): SubmissionError => {
                unconfirmed.set(key, attempt)
                return cardUnconfirmedError(attempt)
            }

            const previous =
                unconfirmed.get(key) ??
                (await findOpenAttempt(scope, sender, action))
            if (previous) {
                const status = await recheckAttempt(scope, previous.txIds)
                if (status === 'unknown') {
                    if (previous.baseUnits !== baseUnits) {
                        throw new CardEarlierTransactionPendingError()
                    }
                    throw remember(previous)
                }
                unconfirmed.delete(key)
                if (
                    status === 'confirmed' &&
                    previous.baseUnits === baseUnits
                ) {
                    return { txIds: previous.txIds }
                }
            }

            const unsignedTxs = await buildTransactions()
            const intentKey: IntentKey = { kind: 'card', action, baseUnits }
            let txIds: string[]
            try {
                ;({ txIds } = await submit({
                    scope,
                    unsignedTxs,
                    source,
                    intentKey,
                }))
            } catch (error) {
                if (isCardOutcomeUnknown(error) && error.txIds.length > 0) {
                    unconfirmed.set(key, {
                        txIds: error.txIds,
                        baseUnits,
                        wasAccepted: false,
                    })
                    throw error
                }
                // The signing pipeline can time out while the submit is still
                // running, and its error has no ids; the open row does.
                const open = await findOpenAttempt(scope, sender, action).catch(
                    () => undefined,
                )
                if (!open) throw toError(error)
                throw remember(open)
            }

            if (
                txIds.length > 0 &&
                (await awaitLanding(scope, txIds)) === 'unknown'
            ) {
                throw remember({ txIds, baseUnits, wasAccepted: true })
            }
            return { txIds }
        },
        // An automatic retry would run the recheck behind the user's back.
        retry: false,
        throwOnError: false,
    })
}
