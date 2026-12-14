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

import { logger } from '../utils/logging'
import type { Nullable } from '../utils/types'
import type { ReadFailureReason } from './read-result'

export type MigrationMechanism =
    | 'sqlite'
    | 'persisted-store'
    | 'keystore'
    | 'legacy-import'
    | 'legacy-wipe'

export type MigrationOperation =
    | 'run'
    | 'delete'
    | 'snapshot'
    | 'restore'
    | 'release'
    | 'rebuild'

export type MigrationOutcome =
    | 'applied'
    | 'skipped'
    | 'deferred'
    | 'failed'
    | 'refused'

// Exported so the runtime lists back the types, the copy that drops unknown keys and the sink's payload.
export const MIGRATION_ACCOUNT_KINDS = [
    'hd',
    'single-key',
    'post-quantum',
    'hardware',
    'multisig',
    'watch',
] as const
export const MIGRATION_COUNT_KEYS = [
    'seen',
    'changed',
    'downgraded',
    'failed',
    'refused',
    'recovered',
    'skipped',
    'deferred',
    'declined',
] as const

/** The custody an account is counted under; never an address or a name. */
export type MigrationAccountKind = (typeof MIGRATION_ACCOUNT_KINDS)[number]

export type MigrationCounts = Record<
    (typeof MIGRATION_COUNT_KEYS)[number],
    number
>

export type MigrationAccountCounts = Partial<
    Record<MigrationAccountKind, number>
>

export type MigrationSkipReason =
    | 'nothing-to-do'
    | 'flag-off'
    | 'waiting-on-step'
    | 'snapshot-exists'
    | 'opted-out'

export type MigrationDeferReason =
    | ReadFailureReason
    | 'not-hydrated'
    | 'write-failed'

export type MigrationFailReason = 'threw' | 'write-failed' | 'timed-out'

export type MigrationRefuseReason =
    | 'source-unread'
    | 'replacement-unread'
    | 'no-replacement'
    | 'mismatch'
    | 'proof-threw'
    | 'refused-earlier'
    | 'schema-newer'
    | 'schema-diverged'

export type MigrationReason =
    | MigrationSkipReason
    | MigrationDeferReason
    | MigrationFailReason
    | MigrationRefuseReason

/** Each outcome carries only the reasons it can have, so a `skipped` cannot say `threw`. */
export type MigrationOutcomeResult =
    | { readonly outcome: 'applied' }
    | { readonly outcome: 'skipped'; readonly reason: MigrationSkipReason }
    | { readonly outcome: 'deferred'; readonly reason: MigrationDeferReason }
    | { readonly outcome: 'failed'; readonly reason: MigrationFailReason }
    | { readonly outcome: 'refused'; readonly reason: MigrationRefuseReason }

/** A migration's identifier. Mint it with `migrationId()` from a code constant, never by casting. */
export type MigrationId = string & { readonly __migrationId: unique symbol }

/**
 * Nothing in an event is free text: every string is a closed union or a
 * `MigrationId`, so no key, address or error message can ride along.
 */
export type MigrationOutcomeEvent = {
    readonly mechanism: MigrationMechanism
    readonly migrationId: MigrationId
    readonly operation: MigrationOperation
    readonly counts?: Partial<MigrationCounts>
    readonly accounts?: MigrationAccountCounts
} & MigrationOutcomeResult

export type MigrationOutcomeSink = (event: MigrationOutcomeEvent) => void

/** Migrations run before `provider.initialize()` binds the sink, so early events wait here. */
export const MIGRATION_EVENT_BUFFER_LIMIT = 200

const MIGRATION_ID_PATTERN = /^[a-z0-9][a-z0-9_./-]{0,79}$/i

export const migrationId = (value: string): MigrationId => {
    if (!MIGRATION_ID_PATTERN.test(value)) {
        // Constant message: a rejected value must never travel into an error.
        throw new Error('Invalid migration id')
    }
    return value as MigrationId
}

const resultOf = (event: MigrationOutcomeEvent): MigrationOutcomeResult => {
    switch (event.outcome) {
        case 'applied': {
            return { outcome: 'applied' }
        }
        case 'skipped': {
            return { outcome: 'skipped', reason: event.reason }
        }
        case 'deferred': {
            return { outcome: 'deferred', reason: event.reason }
        }
        case 'failed': {
            return { outcome: 'failed', reason: event.reason }
        }
        case 'refused': {
            return { outcome: 'refused', reason: event.reason }
        }
    }
}

export const migrationGroupingKey = (event: MigrationOutcomeEvent): string => {
    const reason = event.outcome === 'applied' ? 'none' : event.reason
    return `migration:${event.mechanism}:${event.migrationId}:${event.operation}:${event.outcome}:${reason}`
}

const pickNumbers = <K extends string>(
    source: Partial<Record<K, number>> | undefined,
    keys: readonly K[],
): Partial<Record<K, number>> | undefined => {
    if (source === undefined || source === null) return undefined
    const picked: Partial<Record<K, number>> = {}
    for (const key of keys) {
        const value: unknown = source[key]
        if (typeof value === 'number' && Number.isFinite(value)) {
            picked[key] = value
        }
    }
    return picked
}

// Copies the named fields only: a caller's extra properties (an address, an
// error message) never reach the sink, even if a cast smuggled them in.
const closedCopy = (event: MigrationOutcomeEvent): MigrationOutcomeEvent => {
    const counts = pickNumbers(event.counts, MIGRATION_COUNT_KEYS)
    const accounts = pickNumbers(event.accounts, MIGRATION_ACCOUNT_KINDS)
    return {
        mechanism: event.mechanism,
        migrationId: event.migrationId,
        operation: event.operation,
        ...(counts === undefined ? {} : { counts }),
        ...(accounts === undefined ? {} : { accounts }),
        ...resultOf(event),
    }
}

let boundSink: Nullable<MigrationOutcomeSink> = null
let buffered: MigrationOutcomeEvent[] = []

const deliver = (sink: MigrationOutcomeSink, event: MigrationOutcomeEvent) => {
    try {
        sink(event)
    } catch {
        // No error object: a sink's failure could quote what it was handed.
        logger.warn('[Migration] outcome sink threw')
    }
}

/**
 * Reports how a migration ended, whatever the outcome. Never throws. Before a
 * sink is bound the first `MIGRATION_EVENT_BUFFER_LIMIT` events are held and
 * delivered, in order, when it binds.
 */
export const reportMigrationOutcome = (event: MigrationOutcomeEvent): void => {
    try {
        const copy = closedCopy(event)
        // The context key is `outcome` because the logger redacts a key named `key`.
        logger.info('[Migration] outcome', {
            outcome: migrationGroupingKey(copy),
            counts: copy.counts,
            accounts: copy.accounts,
        })
        if (boundSink !== null) {
            deliver(boundSink, copy)
        } else if (buffered.length < MIGRATION_EVENT_BUFFER_LIMIT) {
            buffered.push(copy)
        }
    } catch {
        // A hostile event (a throwing getter) must not break the migration.
        logger.warn('[Migration] outcome could not be reported')
    }
}

/** Binds the sink and flushes the buffer; `null` unbinds, and later events buffer again. */
export const setMigrationOutcomeSink = (
    sink: Nullable<MigrationOutcomeSink>,
): void => {
    boundSink = sink
    if (sink === null) return
    const pending = buffered
    buffered = []
    for (const event of pending) deliver(sink, event)
}
