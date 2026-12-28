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
// The rows come from this module's summarizers over app strings and several
// packages' state, so no domain package can own this query.
// oxlint-disable-next-line no-restricted-imports
import { useQuery } from '@tanstack/react-query'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useInboxQuery } from '@perawallet/wallet-core-messages'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import {
    logger,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    isExternalCallbackSource,
    useSigningRequest,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import type { WatchRequestSummary } from '../protocol'
import {
    bareWatchRequestSummary,
    dappRequestRow,
    multisigRequestRow,
    type WatchRequestRow,
} from '../requests'
import { summarizeDappRequest, summarizeMultisigRequest } from '../summarize'
import { useWatchSummaryContext } from './useWatchSummaryContext'

export type UseWatchRequestsQueryResult = {
    /** Newest first; `undefined` until the first build lands. */
    requests: Optional<WatchRequestSummary[]>
    /** The shared-account requests are not known yet, so an empty list proves nothing. */
    isIncomplete: boolean
}

// A request that fails to summarize still lists, bare, so the watch says
// "Review on your phone" instead of hiding it; failing the build instead would read
// as "loading", which holds back the whole watch state.
const settle = async (
    summary: Promise<Nullable<WatchRequestSummary>>,
    row: WatchRequestRow,
): Promise<Nullable<WatchRequestSummary>> => {
    try {
        return await summary
    } catch (error) {
        logger.warn('Watch: listing a request it failed to summarize', {
            error,
        })
        return bareWatchRequestSummary(row)
    }
}

const byNewest = (a: WatchRequestSummary, b: WatchRequestSummary) =>
    b.createdAt - a.createdAt || a.id.localeCompare(b.id)

// The pending queue carries no arrival time, so the first sighting stands in.
const useFirstSeenAt = (requests: SignRequest[]): Map<string, number> => {
    const seenRef = useRef(new Map<string, number>())
    const now = Date.now()
    const seen = new Map(
        requests.map(request => [
            request.id,
            seenRef.current.get(request.id) ?? now,
        ]),
    )
    seenRef.current = seen
    return seen
}

export const useWatchRequestsQuery = (
    isPrivacyMode: boolean,
): UseWatchRequestsQueryResult => {
    const context = useWatchSummaryContext(isPrivacyMode)
    const { accounts, locale } = context
    const multisigScope = useSelectedScope(context.fallbackMultisigChainId)
    const { data: inbox, isUnread } = useInboxQuery(multisigScope)
    const { pendingSignRequests } = useSigningRequest()

    const signRequests: MultisigSignRequest[] = inbox.flatMap(item =>
        item.type === 'multisig_sign' ? [item.data] : [],
    )
    // Only what a dApp sent: an in-app send has its own screen open, and a
    // cosign is already listed from the inbox.
    const dappRequests = pendingSignRequests.filter(request =>
        isExternalCallbackSource(request.sourceType),
    )
    const firstSeenAt = useFirstSeenAt(dappRequests)

    const { data, isPlaceholderData } = useQuery({
        queryKey: [
            'watch',
            'requests',
            isPrivacyMode,
            locale,
            // Names and signer eligibility come from the accounts, so a rename
            // or a removal rebuilds the rows.
            accounts.map(account => [
                account.name ?? '',
                ...Object.values(account.chains).map(entry => entry?.address),
            ]),
            dappRequests.map(request => request.id),
            // The response count moves when this device cosigns on the phone,
            // which the status alone doesn't until the threshold is met.
            signRequests.map(signRequest => [
                signRequest.id,
                signRequest.status,
                signRequest.transactionLists[0]?.responses.length ?? 0,
            ]),
        ],
        queryFn: async () => {
            const summaries = await Promise.all([
                ...signRequests.map(signRequest =>
                    settle(
                        summarizeMultisigRequest(context, signRequest),
                        multisigRequestRow(signRequest, context.strings),
                    ),
                ),
                ...dappRequests.map(request => {
                    const seenAt = firstSeenAt.get(request.id) ?? Date.now()
                    return settle(
                        summarizeDappRequest(context, request, seenAt),
                        dappRequestRow(request, seenAt, context.strings),
                    )
                }),
            ])
            return summaries.filter(summary => summary !== null).sort(byNewest)
        },
        // "Loading" holds back the whole watch state, so a rebuild, such as
        // after a privacy flip, keeps the rows it replaces until it lands;
        // buildWatchState re-applies privacy to them meanwhile.
        placeholderData: previous => previous,
        // Reads the phone's own stores and SQLite; must not pause offline.
        networkMode: 'always',
    })

    // The inbox can land before its rows do; the empty list kept meanwhile
    // must not read as "all caught up".
    const isAwaitingRows =
        isPlaceholderData && data?.length === 0 && signRequests.length > 0
    return { requests: data, isIncomplete: isUnread || isAwaitingRows }
}
