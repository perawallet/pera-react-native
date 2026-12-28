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

import { isSameAddress } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    getConfirmedSubmissionAttempts,
    getOpenSubmissionAttempts,
    reconcileOpenSubmissions,
    STALE_OPEN_ATTEMPT_MS,
    type SubmissionAttempt,
} from '@perawallet/wallet-core-signing'
import { logger, withTimeout } from '@perawallet/wallet-core-shared'

const SETTLE_TIMEOUT_MS = 8000
const LANDED_WINDOW_MS = 10 * 60 * 1000

export type SendIntent = {
    sender: string
    receiver: string
    assetId: string
    /** Base units of the asset. */
    baseUnits: string
}

/**
 * What became of an earlier send of the same amount to the same recipient:
 * `may-land` while it is unsettled, `landed` for a while after it went through,
 * `clear` when there is none, it can't land any more, or the user replaced it.
 */
export type RepeatSendState = 'clear' | 'may-land' | 'landed'

const readRepeatSendState = async (
    scope: ChainScope,
    intent: SendIntent,
): Promise<RepeatSendState> => {
    // Not filtered by the row's sender: an express group's first transaction
    // can be the receiver's opt-in.
    const isIdentical = ({ intentKey }: SubmissionAttempt) =>
        intentKey?.kind === 'send' &&
        isSameAddress(scope.chainId, intentKey.sender, intent.sender) &&
        isSameAddress(scope.chainId, intentKey.receiver, intent.receiver) &&
        intentKey.assetId === intent.assetId &&
        intentKey.baseUnits === intent.baseUnits

    const open = await getOpenSubmissionAttempts({
        scope,
        unevaluatableBefore: Date.now() - STALE_OPEN_ATTEMPT_MS,
    })
    // The row can't say whether the user saw the result: settling overwrites it.
    const confirmed = await getConfirmedSubmissionAttempts({
        scope,
        resolvedAfter: Date.now() - LANDED_WINDOW_MS,
    })

    // A replacement the node never answered for may not have reached it, so the
    // send it was meant to replace can still land.
    const replacedIds = new Set(
        open
            .filter(row => row.status !== 'unknown')
            .map(row => row.replacesAttemptId),
    )
    const identical = open.filter(isIdentical)
    if (
        identical.some(
            ({ id, status }) => status !== 'confirming' && !replacedIds.has(id),
        )
    ) {
        return 'may-land'
    }
    return identical.some(({ status }) => status === 'confirming') ||
        confirmed.some(isIdentical)
        ? 'landed'
        : 'clear'
}

/** Asks the chain about an unsettled send first, so one that expired doesn't count. */
export const checkRepeatSend = async (
    scope: ChainScope,
    intent: SendIntent,
): Promise<RepeatSendState> => {
    const state = await readRepeatSendState(scope, intent)
    if (state !== 'may-land') return state
    try {
        await withTimeout(
            reconcileOpenSubmissions(scope.chainId),
            SETTLE_TIMEOUT_MS,
            'open send recheck',
        )
    } catch (error) {
        logger.warn('Open send recheck failed', { error })
    }
    return readRepeatSendState(scope, intent)
}
