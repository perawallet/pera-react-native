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

import { chainAccountOf } from '@perawallet/wallet-core-accounts'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import {
    ACTIONABLE_SIGN_REQUEST_STATUSES,
    type MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'
import { logger } from '@perawallet/wallet-core-shared'
import {
    isSignRequestPastApproval,
    isSignRequestPending,
    signingEventBus,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import { getInFlightCosignAddresses, localCosignersOf } from '@modules/multisig'
import { awaitRejection } from './awaitSigningOutcome'
import { watchRequestRefOf, type WatchOutcome } from './protocol'
import {
    findDappRequest,
    readSignRequest,
    type ReadWatchActionState,
    type WatchActionState,
    type WatchInFlight,
} from './watchActionState'

// Only the queue head has an actor, and only a failed actor still takes a reject
// once past its gate. One that failed while sending may already have delivered
// the signature, so "Rejected" could be false.
const hasFailed = (
    { currentRequest, currentActorRef }: WatchActionState,
    request: SignRequest,
): boolean => {
    if (currentRequest?.id !== request.id) return false
    const snapshot = currentActorRef?.getSnapshot()
    return (
        snapshot?.matches('failed') === true &&
        snapshot.context.failedDuringState !== 'transporting'
    )
}

const rejectDapp = async (
    read: ReadWatchActionState,
    id: string,
    deadline: number,
): Promise<WatchOutcome> => {
    const request = findDappRequest(read().pendingSignRequests, id)
    if (!request) return 'changed'
    // Past its gate it is signing or sending, and a reject can no longer stop it.
    if (isSignRequestPastApproval(request.id) && !hasFailed(read(), request)) {
        return 'openPhone'
    }
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) return 'openPhone'

    return awaitRejection({
        events: signingEventBus,
        requestId: request.id,
        timeoutMs: remainingMs,
        isQueued: () => isSignRequestPending(request.id),
        reject: () => read().rejectRequest(request),
    })
}

const rejectMultisig = async (
    read: ReadWatchActionState,
    signRequestId: string,
    deadline: number,
): Promise<WatchOutcome> => {
    // Read once: a decline can't be undone, and another network can have a
    // request with the same id.
    const initial = read()
    const { scope, deviceId } = initial
    let signRequest: MultisigSignRequest
    try {
        signRequest = await readSignRequest(initial, signRequestId)
    } catch (error) {
        logger.warn('Watch: reading a sign request failed', { error })
        return 'failed'
    }
    if (!ACTIONABLE_SIGN_REQUEST_STATUSES.has(signRequest.status)) {
        return 'changed'
    }
    const { context, pendingSignRequests, decline } = read()
    // The watch hides the request in privacy mode, so this was sent before it.
    if (context.isPrivacyMode) return 'openPhone'
    // A cosign queued or signing for this request would race the decline.
    const inFlightCosigns = getInFlightCosignAddresses(
        pendingSignRequests,
        signRequestId,
    )
    if (inFlightCosigns.size > 0) return 'openPhone'
    const { chainId, localKey, hasHardware } = localCosignersOf(
        signRequest,
        context.accounts,
        context.fallbackMultisigChainId,
    )
    // A Ledger participant declines only on its device, and declining for the
    // rest alone would leave this device's answer half given.
    if (hasHardware) return 'openPhone'
    // Every unsigned participant this phone holds a local key for, whatever
    // its signing scheme: a decline signs nothing.
    const addresses = localKey.flatMap(
        account => chainAccountOf(account, chainId)?.address ?? [],
    )
    if (addresses.length === 0) return 'openPhone'
    if (!deviceId) return 'failed'
    if (Date.now() >= deadline) return 'openPhone'
    if (toScopeKey(read().scope) !== toScopeKey(scope)) return 'changed'
    try {
        await decline({ scope, deviceId, signRequestId, addresses })
        return 'rejected'
    } catch (error) {
        logger.warn('Watch: declining a sign request failed', { error })
        return 'failed'
    }
}

/** A second reject for a request already being rejected shares its outcome. */
export const rejectWatchRequest = (
    read: ReadWatchActionState,
    inFlight: WatchInFlight,
    requestId: string,
    deadline: number,
): Promise<WatchOutcome> => {
    // An approve under way can't be called back, and a reject beside it would
    // race the signature.
    if (inFlight.approvals.has(requestId)) return Promise.resolve('openPhone')
    const existing = inFlight.rejections.get(requestId)
    if (existing) return existing
    const ref = watchRequestRefOf(requestId)
    if (!ref) return Promise.resolve('failed')

    const outcome = (
        ref.source === 'multisig'
            ? rejectMultisig(read, ref.id, deadline)
            : rejectDapp(read, ref.id, deadline)
    ).finally(() => inFlight.rejections.delete(requestId))
    inFlight.rejections.set(requestId, outcome)
    return outcome
}
