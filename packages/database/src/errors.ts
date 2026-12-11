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

import { AppError, ErrorCategory } from '@perawallet/wallet-core-shared'

export type DatabaseErrorKind = 'unreadable' | 'transient' | 'rejected'

// SQLite's own result text, which expo-sqlite, better-sqlite3 and sqlite-wasm
// all carry in the message, so one list serves every host.
const UNREADABLE_PATTERNS = [
    'file is not a database',
    'database disk image is malformed',
    'malformed database schema',
]

// A file iOS data protection keeps closed before first unlock fails to open
// like this; reading it as corrupt would move a healthy database aside.
const TRANSIENT_PATTERNS = [
    'database or disk is full',
    'disk i/o error',
    'out of memory',
    'database is locked',
    'database table is locked',
    'unable to open database file',
    'could not open database',
]

const MAX_CAUSE_DEPTH = 8

const messagesOf = (error: unknown): string[] => {
    const messages: string[] = []
    let current: unknown = error
    for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth++) {
        if (!(current instanceof Error)) break
        messages.push(current.message.toLowerCase())
        current = current.cause
    }
    return messages
}

const matchesAny = (
    messages: readonly string[],
    patterns: readonly string[],
): boolean =>
    messages.some(message =>
        patterns.some(pattern => message.includes(pattern)),
    )

/** Walks the `cause` chain, since drizzle wraps the driver's error. */
export const classifyDatabaseError = (error: unknown): DatabaseErrorKind => {
    const messages = messagesOf(error)
    if (matchesAny(messages, TRANSIENT_PATTERNS)) return 'transient'
    if (matchesAny(messages, UNREADABLE_PATTERNS)) return 'unreadable'
    return 'rejected'
}

export type DatabaseSchemaMismatch = 'newer' | 'diverged'

const MISMATCH_MESSAGES: Record<DatabaseSchemaMismatch, string> = {
    newer: 'The database was written by a newer app version',
    diverged: 'The database migrations differ from this app version',
}

export class DatabaseSchemaMismatchError extends AppError {
    readonly mismatch: DatabaseSchemaMismatch

    constructor(mismatch: DatabaseSchemaMismatch) {
        super(MISMATCH_MESSAGES[mismatch], { category: ErrorCategory.STORAGE })
        // Set explicitly so minification cannot rename the report's group.
        this.name = 'DatabaseSchemaMismatchError'
        this.mismatch = mismatch
    }
}
