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
    CompleteMultisigHandoffArgs,
    HandoffAssemblyContext,
    HandoffPollDetail,
    HandoffPollOutcome,
    ResolveHandoffOutcomeArgs,
} from '@perawallet/wallet-core-signing'

const fromBase64 = (value: string): Uint8Array =>
    Uint8Array.from(atob(value), char => char.charCodeAt(0))

export const classifyHandoffPoll = async (
    detail: HandoffPollDetail,
    { expectedRawTransactionsBase64 }: HandoffAssemblyContext,
): Promise<HandoffPollOutcome> => {
    if (detail.status === 'declined' || detail.status === 'expired') {
        return { kind: 'soft-reject', reason: detail.status }
    }
    if (detail.status === 'failed') {
        return {
            kind: 'error',
            reason: {
                kind: 'backend-failed',
                displayReason: detail.fail_reason_display,
            },
        }
    }
    return detail.status === 'ready'
        ? {
              kind: 'ready',
              assembledBytes: expectedRawTransactionsBase64.map(fromBase64),
          }
        : { kind: 'keep-polling' }
}

export const resolveHandoffOutcome = async ({
    outcome,
    handoff,
    messages,
    delivery,
    cancelRequest,
}: ResolveHandoffOutcomeArgs): Promise<void> => {
    const peer = handoff.recovery
    if (outcome.kind === 'ready') {
        if (peer) {
            await delivery.deliverResult(
                peer.clientId,
                peer.payloadId,
                outcome.assembledBytes.map(bytes =>
                    btoa(String.fromCharCode(...bytes)),
                ),
            )
        }
        return
    }
    if (peer) {
        const deliver =
            outcome.kind === 'soft-reject'
                ? delivery.deliverSoftReject
                : delivery.deliverError
        await deliver(
            peer.clientId,
            peer.payloadId,
            new Error(
                outcome.kind === 'soft-reject'
                    ? messages[outcome.reason]
                    : messages.failed,
            ),
        )
    }
    await cancelRequest?.()
}

export const completeMultisigHandoff = async ({
    outcome,
    deps,
    alreadySubmittedTxIds,
}: CompleteMultisigHandoffArgs): Promise<void> => {
    if (!alreadySubmittedTxIds && outcome.kind !== 'ready') {
        await deps.decline()
        if (outcome.kind === 'soft-reject') {
            await deps.onSoftRejected(outcome.reason)
        } else {
            await deps.onFailed()
            deps.reportError(new Error(outcome.reason.kind))
        }
        deps.removeHandoff()
        return
    }

    let txIds = alreadySubmittedTxIds
    if (!txIds && outcome.kind === 'ready') {
        txIds = await deps.submit(outcome.assembledBytes)
        deps.recordSubmitted?.(txIds, { isUnknown: false })
    }
    await deps.markConfirmed()
    await deps.onSubmitted(txIds ?? [])
    deps.removeHandoff()
}
