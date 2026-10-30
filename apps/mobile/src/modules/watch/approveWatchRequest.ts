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

import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { signingEventBus } from '@perawallet/wallet-core-signing'
import { awaitSigningOutcome } from './awaitSigningOutcome'
import {
    watchRequestRefOf,
    type WatchOutcome,
    type WatchRequestSummary,
} from './protocol'
import { summarizeDappRequest, summarizeMultisigRequest } from './summarize'
import {
    findDappRequest,
    readSignRequest,
    type ReadWatchActionState,
    type WatchInFlight,
} from './watchActionState'

// The watch's copy is never trusted: only a summary rebuilt from fresh data,
// still approvable and carrying the same digest, lets a request be signed.
const isUnchanged = async (
    summarize: () => Promise<Nullable<WatchRequestSummary>>,
    digest: string,
): Promise<boolean> => {
    try {
        const summary = await summarize()
        return !!summary?.approval && summary.approval.digest === digest
    } catch (error) {
        logger.warn('Watch: a request failed to summarize on approve', {
            error,
        })
        return false
    }
}

const approveMultisig = async (
    read: ReadWatchActionState,
    signRequestId: string,
    digest: string,
    deadline: number,
): Promise<WatchOutcome> => {
    let signRequest: MultisigSignRequest
    try {
        signRequest = await readSignRequest(read(), signRequestId)
    } catch (error) {
        logger.warn('Watch: reading a sign request failed', { error })
        return 'failed'
    }
    const isSame = await isUnchanged(
        () => summarizeMultisigRequest(read().context, signRequest),
        digest,
    )
    if (!isSame) return 'changed'
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) return 'openPhone'

    const result = read().dispatchCosign(signRequest)
    // An empty dispatch means a cosign that isn't ours is already in flight
    // (ours share one promise), so its outcome belongs to the phone.
    if (result.kind !== 'dispatched' || result.requestIds.length === 0) {
        return 'openPhone'
    }
    return awaitSigningOutcome({
        events: signingEventBus,
        requestIds: result.requestIds,
        timeoutMs: remainingMs,
        onAwaitingUser: id => {
            // A gate reached past the deadline, with the JS thread busy, can still
            // beat the timer; signing would contradict the `openPhone` it then sends.
            if (Date.now() >= deadline) return
            const { pendingSignRequests, signAndSendRequest } = read()
            const request = pendingSignRequests.find(queued => queued.id === id)
            if (request) signAndSendRequest(request)
        },
    })
}

const approveDapp = async (
    read: ReadWatchActionState,
    id: string,
    digest: string,
    deadline: number,
): Promise<WatchOutcome> => {
    const request = findDappRequest(read().pendingSignRequests, id)
    if (!request) return 'changed'
    const isSame = await isUnchanged(
        // The digest doesn't cover when the request arrived.
        () => summarizeDappRequest(read().context, request, Date.now()),
        digest,
    )
    if (!isSame) return 'changed'

    const { pendingSignRequests } = read()
    if (!pendingSignRequests.includes(request)) return 'changed'
    // Only the queue head has an approval gate; the rest wait on the phone.
    if (pendingSignRequests[0] !== request) return 'openPhone'
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) return 'openPhone'

    return awaitSigningOutcome({
        events: signingEventBus,
        requestIds: [request.id],
        timeoutMs: remainingMs,
        onAwaitingUser: () => {
            if (Date.now() >= deadline) return
            const { pendingSignRequests: queue, signAndSendRequest } = read()
            // The very request whose summary matched, not a later one that
            // reused its id.
            if (queue.includes(request)) signAndSendRequest(request)
        },
    })
}

/**
 * A second approve for a request already being approved shares its outcome
 * when it carries the same digest, and is answered `changed` when it doesn't:
 * it approved something other than what is being signed.
 */
export const approveWatchRequest = (
    read: ReadWatchActionState,
    inFlight: WatchInFlight,
    requestId: string,
    digest: string,
    deadline: number,
): Promise<WatchOutcome> => {
    // A decline under way would race the signature.
    if (inFlight.rejections.has(requestId)) return Promise.resolve('openPhone')
    const existing = inFlight.approvals.get(requestId)
    if (existing) {
        return existing.digest === digest
            ? existing.outcome
            : Promise.resolve('changed')
    }
    const ref = watchRequestRefOf(requestId)
    if (!ref) return Promise.resolve('failed')

    const outcome = (
        ref.source === 'multisig'
            ? approveMultisig(read, ref.id, digest, deadline)
            : approveDapp(read, ref.id, digest, deadline)
    ).finally(() => inFlight.approvals.delete(requestId))
    inFlight.approvals.set(requestId, { digest, outcome })
    return outcome
}
