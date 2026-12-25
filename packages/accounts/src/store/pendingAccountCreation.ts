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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
    logger,
    registerStore,
    type Nullable,
} from '@perawallet/wallet-core-shared'

export type PendingRollback = () => Promise<void>

type PendingAccountCreationState = {
    pendingRollback: Nullable<PendingRollback>
    resetState: () => void
}

const STORE_NAME = 'pending-account-creation-store'

const initialState = {
    pendingRollback: null as Nullable<PendingRollback>,
}

export const usePendingAccountCreationStore: UseBoundStore<
    StoreApi<PendingAccountCreationState>
> = create<PendingAccountCreationState>(set => ({
    ...initialState,
    resetState: () => set(initialState),
}))

let runningRollback: Promise<void> = Promise.resolve()

const runRollback = (rollback: PendingRollback): Promise<void> => {
    const run = rollback().catch((error: unknown) => {
        logger.warn('Could not remove the keys of an abandoned account', {
            error,
        })
    })
    runningRollback = Promise.all([runningRollback, run]).then(() => {})
    return run
}

export const setPendingAccountRollback = (rollback: PendingRollback): void => {
    const existing = usePendingAccountCreationStore.getState().pendingRollback
    if (existing && existing !== rollback) {
        void runRollback(existing)
    }
    usePendingAccountCreationStore.setState({ pendingRollback: rollback })
}

export const clearPendingAccountRollback = (): void => {
    usePendingAccountCreationStore.setState({ pendingRollback: null })
}

export const consumePendingAccountRollback = async (): Promise<void> => {
    const cb = usePendingAccountCreationStore.getState().pendingRollback
    usePendingAccountCreationStore.setState({ pendingRollback: null })
    if (cb) await runRollback(cb)
}

/**
 * Hands the last draft's rollback to the caller, so a later draft can neither
 * run nor replace it.
 */
export const takePendingAccountRollback = (): Nullable<PendingRollback> => {
    const rollback = usePendingAccountCreationStore.getState().pendingRollback
    clearPendingAccountRollback()
    return rollback && (() => runRollback(rollback))
}

/** Waits for the rollbacks already started, leaving a pending one alone. */
export const waitForRunningRollbacks = (): Promise<void> => runningRollback

/**
 * Rolls back the last draft and waits for every rollback to end. For a draft
 * whose keys can have the same ids as those a rollback removes.
 */
export const settlePendingAccountRollback = async (): Promise<void> => {
    await consumePendingAccountRollback()
    await runningRollback
}

registerStore({
    name: STORE_NAME,
    clearStorage: () => {},
    resetState: () => usePendingAccountCreationStore.getState().resetState(),
})
