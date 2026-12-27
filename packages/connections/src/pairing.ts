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

import { toError, withTimeout } from '@perawallet/wallet-core-shared'
import type { ConnectionOrigin } from '@perawallet/wallet-extension-connections'
import {
    CONNECTION_LATE_PAIRING_GRACE_MS,
    CONNECTION_OUTCOME_TIMEOUT_MS,
    waitForPairingOutcome,
    type ConnectionPairingOutcome,
} from './pairingOutcome'
import type { ConnectionRegistryClient } from './registry'

export type ConnectionPairingResult =
    /** `pair` itself failed — no handler took the URI, or the transport never came up. */
    | { type: 'connect-failed'; error: Error }
    /** The peer answered with a proposal; the approval sheet is on its way. */
    | { type: 'session' }
    /** The peer's answer was a failure (wrong network, rejected handshake, dead bridge). */
    | { type: 'error'; error: Error }
    /** Nothing came back in time. `lateOutcome` is the grace watch `watchLateOutcomeMs` armed. */
    | {
          type: 'timeout'
          pairingId?: string
          lateOutcome?: Promise<ConnectionPairingOutcome>
      }

export type ConnectionPairingOptions = {
    /**
     * Where this pairing entered the wallet; the handler records it on the
     * connection at approval so the post-approval sheets know whether to
     * offer "Return to the dApp" ('external-browser'), suppress themselves
     * ('in-app'), or show plainly ('qr').
     */
    origin?: ConnectionOrigin
    /** Overrides `CONNECTION_OUTCOME_TIMEOUT_MS`. */
    outcomeTimeoutMs?: number
    /**
     * Builds the `connect-failed` error for a readiness wait or `pair` step
     * that never settled. The app supplies its own so its error copy can
     * recognise a timeout without this package knowing that vocabulary.
     */
    pairTimeoutError?: (operation: string, ms: number) => Error
    /**
     * After a timeout, keeps watching the pairing this long and abandons it
     * unless a proposal arrives. A handler keeps its listeners bound for the
     * full request TTL, so without this a straggler pops an approval sheet
     * minutes after the user was told the pairing failed.
     */
    watchLateOutcomeMs?: number
}

// v1 builds its bridge socket inside the connector constructor, and a dead
// bridge URL can hang that setup.
export const CONNECTION_PAIR_TIMEOUT_MS = 10_000

// Bounds the wait for the registry's boot (every handler's initialize and
// restore) so it does not eat into the pair step's own budget.
export const CONNECTION_READY_TIMEOUT_MS = 30_000

// A pair step that never settles would otherwise keep its early-answer watch
// subscribed, and buffering every proposal and error, for good.
const LATE_PAIR_WATCH_MS =
    CONNECTION_PAIR_TIMEOUT_MS + CONNECTION_LATE_PAIRING_GRACE_MS

const PAIR_OPERATION = 'connections.pair'
const READY_OPERATION = 'connections.ready'

// One pairing per handshake topic: the same one-time link can reach the app
// twice (wrapped and raw delivery, a double tap), and a second connector on
// the topic would receive the replayed handshake and queue a duplicate sheet.
const inFlightPairings = new Map<string, Promise<ConnectionPairingResult>>()

// The last `registry.pair` call per handshake topic. A v2 pairing's id is the
// topic itself, so a call that outlives its timeout may share it with a retry.
// Kept until no call on the topic can still ask for it.
const latestPairCalls = new Map<
    string,
    { latest: Promise<string>; openCalls: number }
>()

const trackPairCall = (key: string, paired: Promise<string>): (() => void) => {
    const calls = latestPairCalls.get(key) ?? { latest: paired, openCalls: 0 }
    calls.latest = paired
    calls.openCalls += 1
    latestPairCalls.set(key, calls)
    return () => {
        calls.openCalls -= 1
        if (calls.openCalls === 0 && latestPairCalls.get(key) === calls) {
            latestPairCalls.delete(key)
        }
    }
}

export const trackedPairCallCountForTesting = (): number => latestPairCalls.size

export const resetConnectionPairingStateForTesting = (): void => {
    inFlightPairings.clear()
    latestPairCalls.clear()
}

/**
 * Lets go of a pairing that came up only after it was reported as failed,
 * unless its sheet is already up or a retry took over the same pairing.
 */
const abandonLatePairing = async (
    registry: ConnectionRegistryClient,
    key: string,
    paired: Promise<string>,
    earlyAnswer: Promise<ConnectionPairingOutcome>,
): Promise<void> => {
    const [pairingId, answer] = await Promise.all([
        paired,
        // The watch gave up before the pairing came up: nothing was seen.
        earlyAnswer.catch((): ConnectionPairingOutcome => ({
            type: 'timeout',
        })),
    ])
    if (answer.type === 'proposal') return
    const latest = latestPairCalls.get(key)?.latest
    if (latest !== undefined && latest !== paired) {
        const retriedId = await latest.catch(() => undefined)
        if (retriedId === pairingId) return
    }
    registry.abandonPairing(pairingId)
}

const runPairing = async (
    registry: ConnectionRegistryClient,
    key: string,
    uri: string,
    options?: ConnectionPairingOptions,
): Promise<ConnectionPairingResult> => {
    try {
        await withTimeout(
            registry.whenReady(),
            CONNECTION_READY_TIMEOUT_MS,
            READY_OPERATION,
            options?.pairTimeoutError,
        )
    } catch (error) {
        return { type: 'connect-failed', error: toError(error) }
    }

    const paired = registry.pair(uri, { origin: options?.origin })
    const releasePairCall = trackPairCall(key, paired)
    const pairing = withTimeout(
        paired,
        CONNECTION_PAIR_TIMEOUT_MS,
        PAIR_OPERATION,
        options?.pairTimeoutError,
    )
    // Armed before `pair` resolves so an answer arriving in the same tick
    // the transport comes up is still attributed to this pairing.
    const outcome = waitForPairingOutcome(
        registry,
        pairing,
        options?.outcomeTimeoutMs ?? CONNECTION_OUTCOME_TIMEOUT_MS,
    )

    // Only what arrived while `pair` was still running.
    const earlyAnswer = waitForPairingOutcome(
        registry,
        withTimeout(paired, LATE_PAIR_WATCH_MS, PAIR_OPERATION),
        0,
    )

    let pairingId: string
    let answer: ConnectionPairingOutcome
    try {
        ;[pairingId, answer] = await Promise.all([pairing, outcome])
    } catch (error) {
        // Nothing to let go of when `pair` itself failed.
        abandonLatePairing(registry, key, paired, earlyAnswer)
            .catch(() => undefined)
            .finally(releasePairCall)
        return { type: 'connect-failed', error: toError(error) }
    }
    releasePairCall()

    if (answer.type === 'proposal') return { type: 'session' }
    if (answer.type === 'error') {
        // Terminal, unlike a timeout: nothing keeps watching, so the bound
        // connector has to go now or a reviving bridge pops a ghost sheet.
        registry.abandonPairing(pairingId)
        return { type: 'error', error: answer.error }
    }
    if (options?.watchLateOutcomeMs === undefined) {
        return { type: 'timeout', pairingId }
    }
    return {
        type: 'timeout',
        pairingId,
        lateOutcome: watchLateOutcome(
            registry,
            pairingId,
            options.watchLateOutcomeMs,
        ),
    }
}

const watchLateOutcome = async (
    registry: ConnectionRegistryClient,
    pairingId: string,
    graceMs: number,
): Promise<ConnectionPairingOutcome> => {
    const outcome = await waitForPairingOutcome(registry, pairingId, graceMs)
    if (outcome.type !== 'proposal') registry.abandonPairing(pairingId)
    return outcome
}

/**
 * The "hand the URI to the registry, then wait for the peer's answer"
 * sequence every interactive pairing entry point shares (QR, pasted URI, OS
 * deep link, in-app browser bridge). Callers only see a
 * `ConnectionPairingResult`; which protocol answered is the registry's business.
 */
export const pairConnection = (
    registry: ConnectionRegistryClient,
    uri: string,
    options?: ConnectionPairingOptions,
): Promise<ConnectionPairingResult> => {
    const key = registry.describeUri(uri).topic ?? uri
    const inFlight = inFlightPairings.get(key)
    if (inFlight) return inFlight
    const pairing = runPairing(registry, key, uri, options).finally(() => {
        inFlightPairings.delete(key)
    })
    inFlightPairings.set(key, pairing)
    return pairing
}
