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
    SealedRecordError,
    readSnapshotRecords,
} from '../release-fixtures/keystoreRecords.js'
import type { KeystoreRecord } from '../release-fixtures/keystoreRecords.js'
import type { CapturedSnapshot } from '../release-fixtures/snapshot.js'
import { legacySecretsOf } from './legacyStore.js'

export interface StateChange {
    /** `mmkv/<instance>/<key>`, `keychain/<service>`, `sqlite/<table>` or `legacy/<native method>`. */
    location: string
    change: 'added' | 'removed' | 'changed'
}

/** Locations that change on every boot with no meaning; each entry says why. */
export const VOLATILE_STATE: readonly RegExp[] = [
    // The snapshot launch counter ticks once per boot by design.
    /::launches$/,
    // Written by whichever boot finds a snapshot already taken, so a recovery boot sets it and an undisturbed one does not.
    /::migratedAt$/,
]

export const isVolatile = (location: string): boolean =>
    VOLATILE_STATE.some(pattern => pattern.test(location))

const TABLE_START = /^CREATE TABLE\s+[`"]?([^`"\s(]+)/
const TABLE_ROW = /^INSERT INTO\s+[`"]?([^`"\s(]+)/
const TABLE_INDEX = /^CREATE (?:UNIQUE )?INDEX\s.*?\sON\s+[`"]?([^`"\s(]+)/

/** The dump's statements grouped by the table they belong to, in dump order. */
export const sqliteTables = (databaseSql: string): Map<string, string> => {
    const tables = new Map<string, string[]>()
    let current: string | undefined
    for (const line of databaseSql.split('\n')) {
        if (/^(PRAGMA|BEGIN|COMMIT)/.test(line)) continue
        current =
            TABLE_START.exec(line)?.[1] ??
            TABLE_ROW.exec(line)?.[1] ??
            TABLE_INDEX.exec(line)?.[1] ??
            current
        if (current === undefined) continue
        const lines = tables.get(current) ?? []
        lines.push(line)
        tables.set(current, lines)
    }
    return new Map([...tables].map(([name, lines]) => [name, lines.join('\n')]))
}

const flatten = (snapshot: CapturedSnapshot): Map<string, string> => {
    const flat = new Map<string, string>()
    for (const [instance, entries] of Object.entries(snapshot.mmkv)) {
        for (const [key, value] of Object.entries(entries)) {
            flat.set(`mmkv/${instance}/${key}`, JSON.stringify(value))
        }
    }
    for (const [service, entry] of Object.entries(snapshot.keychain)) {
        flat.set(`keychain/${service}`, JSON.stringify(entry))
    }
    for (const [table, text] of sqliteTables(snapshot.databaseSql)) {
        flat.set(`sqlite/${table}`, text)
    }
    if (snapshot.legacy !== undefined) {
        const { data, plans } = snapshot.legacy
        flat.set('legacy/getLegacyData', JSON.stringify(data))
        flat.set('legacy/getMigrationPlans', JSON.stringify(plans))
    }
    return flat
}

/** Every location whose stored bytes differ between two snapshots, sorted by location. */
export const diffSnapshots = (
    before: CapturedSnapshot,
    after: CapturedSnapshot,
): StateChange[] => {
    const left = flatten(before)
    const right = flatten(after)
    const changes: StateChange[] = []
    for (const location of new Set([...left.keys(), ...right.keys()])) {
        const was = left.get(location)
        const now = right.get(location)
        if (was === undefined) changes.push({ location, change: 'added' })
        else if (now === undefined)
            changes.push({ location, change: 'removed' })
        else if (was !== now) changes.push({ location, change: 'changed' })
    }
    return changes.sort((a, b) => (a.location < b.location ? -1 : 1))
}

export const readRecords = (snapshot: CapturedSnapshot): KeystoreRecord[] => {
    try {
        return readSnapshotRecords(snapshot)
    } catch (error) {
        // Without its master key, or under a different one, no record is readable: all of them are lost.
        if (error instanceof SealedRecordError) return []
        throw error
    }
}

const secretRecordIds = (records: readonly KeystoreRecord[]): Set<string> =>
    new Set(
        records
            .filter(record => (record.secret?.length ?? 0) > 0)
            .map(record => record.id),
    )

const legacySecretIds = (snapshot: CapturedSnapshot): string[] =>
    snapshot.legacy === undefined
        ? []
        : legacySecretsOf(snapshot.legacy).map(secret => secret.id)

/**
 * Keystore record ids that held secret material in `before` and hold none in
 * `after` (a record that moved between layouts keeps its id),
 * `keychain/<service>` for every Keychain entry that is gone, and the id of
 * every Pera 6 secret the store no longer holds.
 */
export const removedSecretIds = (
    before: CapturedSnapshot,
    after: CapturedSnapshot,
): string[] => {
    const kept = secretRecordIds(readRecords(after))
    const removed = [...secretRecordIds(readRecords(before))].filter(
        id => !kept.has(id),
    )
    for (const service of Object.keys(before.keychain)) {
        if (!(service in after.keychain)) removed.push(`keychain/${service}`)
    }
    const legacyKept = new Set(legacySecretIds(after))
    removed.push(...legacySecretIds(before).filter(id => !legacyKept.has(id)))
    return removed.sort()
}
