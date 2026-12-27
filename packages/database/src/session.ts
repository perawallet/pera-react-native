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

import {
    AppError,
    ErrorCategory,
    logger,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'

/** How long clearing the database waits for writes already under way. */
const RUNNING_WRITES_LIMIT_MS = 3000

/** A wipe that died in another extension page never reports its end. */
const SUSPENSION_LIMIT_MS = 60_000

/** The database was emptied after the read behind this work began. */
export class DatabaseClearedError extends AppError {
    constructor() {
        super('The database was cleared before this result was saved.', {
            category: ErrorCategory.STORAGE,
            recoverable: true,
        })
        this.name = 'DatabaseClearedError'
    }
}

/** The database as it was when some work began; over once it is cleared. */
export type DatabaseSession = {
    isOpen: () => boolean
    /** @throws {DatabaseClearedError} once the session is over. */
    assertOpen: () => void
    /** Runs a write, or throws {@link DatabaseClearedError}. */
    write: <T>(write: () => Promise<T>) => Promise<T>
}

let clearCount = 0
let suspendedAt: Nullable<number> = null
const runningWrites = new Set<Promise<unknown>>()

const isSuspended = (): boolean => {
    if (suspendedAt === null) return false
    const elapsedMs = Date.now() - suspendedAt
    // Negative when the device clock moved back.
    return elapsedMs >= 0 && elapsedMs < SUSPENSION_LIMIT_MS
}

/**
 * Open one before reading from the network and write the answer through it, so
 * a read that outlives a wipe can't bring the wiped data back. A write of
 * several statements calls `assertOpen` between them: a wipe waits for it only
 * so long.
 */
export const openDatabaseSession = (): DatabaseSession => {
    const openedAt = isSuspended() ? null : clearCount
    const isOpen = () => clearCount === openedAt
    const assertOpen = () => {
        if (!isOpen()) throw new DatabaseClearedError()
    }
    return {
        isOpen,
        assertOpen,
        write: async write => {
            assertOpen()
            const run = write()
            runningWrites.add(run)
            try {
                return await run
            } finally {
                runningWrites.delete(run)
            }
        },
    }
}

/**
 * Ends every open session, and waits a limited time for the writes already
 * under way. Never rejects: a stuck write must not hold up a wipe.
 */
export const endDatabaseSessions = async (): Promise<void> => {
    clearCount += 1
    if (runningWrites.size === 0) return
    try {
        await withTimeout(
            Promise.allSettled([...runningWrites]),
            RUNNING_WRITES_LIMIT_MS,
            'Waiting for database writes',
        )
    } catch (error) {
        logger.warn('Clearing the database over a write still running', {
            error,
        })
    }
}

/**
 * For an extension page that sees another one start a wipe: ends its sessions,
 * and every one it opens until `resumeDatabaseSessions` is over from the start.
 */
export const suspendDatabaseSessions = (): void => {
    suspendedAt = Date.now()
    void endDatabaseSessions()
}

export const resumeDatabaseSessions = (): void => {
    suspendedAt = null
}
