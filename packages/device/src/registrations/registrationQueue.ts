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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { AppError, type Optional } from '@perawallet/wallet-core-shared'

/** A wipe holds registrations: nothing was sent, or nothing more will be. */
export class RegistrationsPausedError extends AppError {
    constructor() {
        super('Device registrations are paused', {
            retryable: true,
            expected: true,
        })
    }
}

type Turn = { assertNotPaused: () => void; isAbandoned: boolean }

// Module scope, deliberately NOT a `useRef`: every `useDevice()` call site —
// the mount-time registration, a notification-preference toggle mounted from
// a completely different screen, any future caller — must share ONE queue per
// deployment. A per-hook-instance queue only serializes calls made through that
// same mounted instance; two different components calling `registerDevice`
// concurrently would each get their own empty map and still fire two
// independent POSTs.
//
// This queue is the *only* thing that guarantees one id-less create per
// deployment: an id-less call and any call that follows it are chained through
// one promise, so the second always observes the id the first persisted and
// takes the update branch instead of minting a second device row. Do not
// weaken it into a per-call-path lock — `registerDevice` has more than one
// caller per mounted app (the account/network-driven registrar in
// `useDeviceRegistration`, and the notification toggle,
// `useAccountNotificationToggle`) and both usually hold the id
// already. Toggling a preference writes the local store optimistically,
// which changes `useDeviceRegistration`'s `accountsKey` and refires its own
// `registerDevice` call concurrently with the toggle's; if the toggle's own
// call then fails, its rollback fires a third, corrective call. Without a
// queue spanning the whole registration (not just the id-less path), that
// corrective call can lose a race against the second (stale, pre-rollback)
// one still in flight, leaving the server on a flag the persisted local
// store no longer holds. Chaining every call through one promise per
// deployment instead guarantees strict arrival order, so the corrective call
// always resolves last.
const queues = new Map<WalletMode, Promise<void>>()

// The task that runs now, or ran last. One per deployment is enough: the queue
// never runs two at once.
const turns = new Map<WalletMode, Turn>()

let activePauses = 0
let pausesStarted = 0

export const areRegistrationsPaused = (): boolean => activePauses > 0

/**
 * Throws while paused. The returned check throws once any pause has started
 * since: work that a wipe overlapped must not go on after it either.
 */
export const guardAgainstPause = (): (() => void) => {
    if (areRegistrationsPaused()) throw new RegistrationsPausedError()
    const startedBefore = pausesStarted
    return () => {
        if (pausesStarted !== startedBefore) {
            throw new RegistrationsPausedError()
        }
    }
}

/**
 * Until `task` settles, nothing here registers a device or makes a secret. A
 * request already on its way is not stopped; see {@link whenRegistrationSettles}.
 */
export const withRegistrationsPaused = async <T>(
    task: () => Promise<T>,
): Promise<T> => {
    activePauses++
    pausesStarted++
    try {
        return await task()
    } finally {
        activePauses--
    }
}

/**
 * Runs `task` after every earlier one of this deployment. Not re-entrant: a
 * task that waits for another one of its deployment never ends. A task may take
 * the `device-secret:<deployment>` lock, so its holder must never wait here. The
 * one exception is a wipe, which waits 5 s at most: a task must check the pause
 * right before it takes that lock.
 */
export const runInRegistrationQueue = async <T>(
    deployment: WalletMode,
    task: () => Promise<T>,
): Promise<T> => {
    const turn: Turn = {
        assertNotPaused: guardAgainstPause(),
        isAbandoned: false,
    }
    const run = async () => {
        turn.assertNotPaused()
        turns.set(deployment, turn)
        return task()
    }
    const previous = queues.get(deployment)
    const result = previous ? previous.then(run) : run()
    // Always-resolving tail: one call's rejection must not wedge every
    // later call for this deployment behind a promise that will never settle.
    queues.set(
        deployment,
        result.then(
            () => undefined,
            () => undefined,
        ),
    )
    return result
}

/** For the running task, before each further request. */
export const assertRegistrationMaySend = (deployment: WalletMode): void =>
    turns.get(deployment)?.assertNotPaused()

/** For the running task, before it stores a result. */
export const assertRegistrationMayStore = (deployment: WalletMode): void => {
    if (turns.get(deployment)?.isAbandoned) throw new RegistrationsPausedError()
}

/**
 * Resolves once the registrations queued so far are done, or after `timeoutMs`.
 * Under a pause, a request that outlasts the timeout is given up: whatever it
 * answers is not stored, so the device ids read next are the final ones.
 */
export const whenRegistrationSettles = async (
    deployment: WalletMode,
    timeoutMs: number,
): Promise<void> => {
    const tail = queues.get(deployment)
    if (!tail) return
    let timer: Optional<ReturnType<typeof setTimeout>>
    const timeout = new Promise<void>(resolve => {
        timer = setTimeout(() => {
            const turn = turns.get(deployment)
            if (turn && areRegistrationsPaused()) turn.isAbandoned = true
            resolve()
        }, timeoutMs)
    })
    await Promise.race([tail, timeout])
    clearTimeout(timer)
}

/** Tests only: a task that never settles would hold up every later test. */
export const resetRegistrationQueuesForTests = (): void => {
    queues.clear()
    turns.clear()
}
