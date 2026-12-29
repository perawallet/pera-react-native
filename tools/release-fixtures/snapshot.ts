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
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { KeychainEntry, MmkvValue } from './drivers/contract.js'

/** What Pera 6's native module returns, before the app decodes it. */
export interface CapturedLegacyStore {
    data: unknown
    plans: unknown
}

export interface CapturedSnapshot {
    mmkv: Record<string, Record<string, MmkvValue>>
    keychain: Record<string, KeychainEntry>
    databaseSql: string
    /** Absent once the store is wiped, and on a device Pera 6 never ran on. */
    legacy?: CapturedLegacyStore
}

const MMKV_DIR = 'mmkv'
const KEYCHAIN_FILE = 'keychain.json'
const DATABASE_FILE = 'database.sql'
const LEGACY_DIR = 'legacy'
const LEGACY_DATA_FILE = `${LEGACY_DIR}/getLegacyData.json`
const LEGACY_PLANS_FILE = `${LEGACY_DIR}/getMigrationPlans.json`

const sortKeys = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortKeys)
    if (value !== null && typeof value === 'object') {
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(value).sort()) {
            sorted[key] = sortKeys((value as Record<string, unknown>)[key])
        }
        return sorted
    }
    return value
}

/** Keys sorted at every depth, 2-space indent, trailing newline. */
export const serializeJson = (value: unknown): string =>
    `${JSON.stringify(sortKeys(value), null, 2)}\n`

const write = (dir: string, relative: string, text: string): string => {
    const path = join(dir, relative)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return relative
}

/** Returns the written paths, relative to `dir`, sorted. */
export const writeSnapshot = (
    dir: string,
    snapshot: CapturedSnapshot,
): string[] => {
    const written = [
        write(dir, KEYCHAIN_FILE, serializeJson(snapshot.keychain)),
        write(dir, DATABASE_FILE, snapshot.databaseSql),
    ]
    for (const [id, entries] of Object.entries(snapshot.mmkv)) {
        written.push(
            write(
                dir,
                `${MMKV_DIR}/${encodeURIComponent(id)}.json`,
                serializeJson(entries),
            ),
        )
    }
    if (snapshot.legacy !== undefined) {
        const { data, plans } = snapshot.legacy
        written.push(
            write(dir, LEGACY_DATA_FILE, serializeJson(data)),
            write(dir, LEGACY_PLANS_FILE, serializeJson(plans)),
        )
    }
    return written.sort()
}

const readJson = <T>(dir: string, relative: string): T =>
    JSON.parse(readFileSync(join(dir, relative), 'utf8')) as T

const readStores = (dir: string): CapturedSnapshot => {
    const mmkv: CapturedSnapshot['mmkv'] = {}
    const instances = join(dir, MMKV_DIR)
    // A state with no instance writes no directory.
    const names = existsSync(instances) ? readdirSync(instances).sort() : []
    for (const name of names) {
        if (!name.endsWith('.json')) continue
        const id = decodeURIComponent(name.slice(0, -'.json'.length))
        mmkv[id] = readJson(dir, `${MMKV_DIR}/${name}`)
    }
    return {
        mmkv,
        keychain: readJson(dir, KEYCHAIN_FILE),
        databaseSql: readFileSync(join(dir, DATABASE_FILE), 'utf8'),
    }
}

export const readSnapshot = (dir: string): CapturedSnapshot => {
    if (!existsSync(join(dir, LEGACY_DIR))) return readStores(dir)
    // A device still on Pera 6 has no app stores yet.
    const stores = existsSync(join(dir, KEYCHAIN_FILE))
        ? readStores(dir)
        : { mmkv: {}, keychain: {}, databaseSql: '' }
    return {
        ...stores,
        legacy: {
            data: readJson(dir, LEGACY_DATA_FILE),
            plans: readJson(dir, LEGACY_PLANS_FILE),
        },
    }
}
