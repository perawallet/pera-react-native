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
    MigrationMechanism,
    Nullable,
} from '@perawallet/wallet-core-shared'
import type { CapturedSnapshot } from '../release-fixtures/snapshot.js'
import { sqliteTables } from './stateDiff.js'

export interface AdvancedMarker {
    mechanism: MigrationMechanism
    /** Null for SQLite, whose rows carry the migration's tag, not its reported id. */
    migrationId: Nullable<string>
}

const DEFAULT_INSTANCE = 'mmkv.default'
const LEDGER_INSTANCE = 'pera-provider-migrations'
const LEDGER_KEY = '@algorandfoundation/provider-migrations'
const DRIZZLE_TABLE = '__drizzle_migrations'
// Mirrors `MIGRATION_STEPS_KEY` in the platform extension.
const LEGACY_STEPS_KEY = 'legacy-migration-steps'

// Mirrors `keystoreRevisionId` in the provider's moduleIds.ts, which the tools
// cannot import (it needs the app's package graph). A module missing here
// reports under its own id.
const REVISION_ID_PREFIXES: Record<string, string> = {
    'com.perawallet.wallet/keystore-preflight': 'keystore-preflight',
    '@algorandfoundation/react-native-keystore': 'keystore-core',
    'com.perawallet.wallet/keystore-repairs': 'keystore-repairs',
}

const parseJson = (value: unknown): unknown => {
    if (typeof value !== 'string') return undefined
    try {
        return JSON.parse(value)
    } catch {
        return undefined
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const migrationTags = (snapshot: CapturedSnapshot): string[] => {
    const rows = sqliteTables(snapshot.databaseSql).get(DRIZZLE_TABLE) ?? ''
    return [
        ...rows.matchAll(
            /^INSERT INTO "?__drizzle_migrations"? VALUES\(\d+,'((?:[^']|'')*)'/gm,
        ),
    ].map(match => match[1])
}

const storeVersions = (snapshot: CapturedSnapshot): Map<string, number> => {
    const versions = new Map<string, number>()
    for (const [key, value] of Object.entries(
        snapshot.mmkv[DEFAULT_INSTANCE] ?? {},
    )) {
        const blob = parseJson(value)
        if (
            isRecord(blob) &&
            'state' in blob &&
            typeof blob.version === 'number'
        ) {
            versions.set(key, blob.version)
        }
    }
    return versions
}

const ledgerRevisions = (snapshot: CapturedSnapshot): Map<string, number> => {
    const ledger = parseJson(snapshot.mmkv[LEDGER_INSTANCE]?.[LEDGER_KEY])
    const revisions = new Map<string, number>()
    if (!isRecord(ledger)) return revisions
    for (const [module, entry] of Object.entries(ledger)) {
        if (isRecord(entry) && typeof entry.id === 'number') {
            revisions.set(module, entry.id)
        }
    }
    return revisions
}

const legacyStepVersions = (snapshot: CapturedSnapshot): [string, number][] => {
    const record = parseJson(
        snapshot.mmkv[DEFAULT_INSTANCE]?.[LEGACY_STEPS_KEY],
    )
    if (!isRecord(record)) return []
    return Object.entries(record).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
    )
}

/**
 * Every migration marker `after` holds past `before`: a SQLite migration row,
 * a persisted store whose version rose, a keystore revision the ledger gained,
 * a Pera 6 import step recorded, the Pera 6 store gone.
 */
export const advancedMarkers = (
    before: CapturedSnapshot,
    after: CapturedSnapshot,
): AdvancedMarker[] => {
    const markers: AdvancedMarker[] = []

    const knownTags = new Set(migrationTags(before))
    for (const tag of migrationTags(after)) {
        if (!knownTags.has(tag))
            markers.push({ mechanism: 'sqlite', migrationId: null })
    }

    const wasVersions = storeVersions(before)
    for (const [store, version] of storeVersions(after)) {
        const was = wasVersions.get(store)
        if (was !== undefined && version > was) {
            markers.push({
                mechanism: 'persisted-store',
                migrationId: `${store}/v${version}`,
            })
        }
    }

    const wasRevisions = ledgerRevisions(before)
    for (const [module, revision] of ledgerRevisions(after)) {
        const prefix = REVISION_ID_PREFIXES[module] ?? module
        for (
            let id = (wasRevisions.get(module) ?? 0) + 1;
            id <= revision;
            id++
        ) {
            markers.push({
                mechanism: 'keystore',
                migrationId: `${prefix}/${id}`,
            })
        }
    }

    const wasSteps = new Map(legacyStepVersions(before))
    for (const [step, version] of legacyStepVersions(after)) {
        if (version > (wasSteps.get(step) ?? 0)) {
            markers.push({
                mechanism: 'legacy-import',
                migrationId: `legacy-import/${step}/v${version}`,
            })
        }
    }
    if (before.legacy !== undefined && after.legacy === undefined) {
        markers.push({
            mechanism: 'legacy-wipe',
            migrationId: 'legacy-wipe/store',
        })
    }
    return markers
}
