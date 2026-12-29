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
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readSnapshot, serializeJson, writeSnapshot } from '../snapshot'
import type { CapturedSnapshot } from '../snapshot'

describe('serializeJson', () => {
    it('sorts keys at every depth, indents by two and ends with a newline', () => {
        const text = serializeJson({
            b: 1,
            a: { d: [{ z: 1, y: 2 }], c: null },
        })

        expect(text).toBe(
            [
                '{',
                '  "a": {',
                '    "c": null,',
                '    "d": [',
                '      {',
                '        "y": 2,',
                '        "z": 1',
                '      }',
                '    ]',
                '  },',
                '  "b": 1',
                '}',
                '',
            ].join('\n'),
        )
    })

    it('gives the same text whatever order the keys were inserted in', () => {
        expect(serializeJson({ a: 1, b: 2 })).toBe(
            serializeJson({ b: 2, a: 1 }),
        )
    })
})

describe('writeSnapshot and readSnapshot', () => {
    let dir: string

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'snapshot-spec-'))
    })

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true })
    })

    const snapshot: CapturedSnapshot = {
        mmkv: {
            'mmkv.default': { 'accounts-store': '{"state":{}}' },
            'weird/id with spaces': { flag: true },
        },
        keychain: {
            'app-secret': { username: 'master', password: 'aa', options: {} },
        },
        databaseSql: 'CREATE TABLE t (id INTEGER);\n',
    }

    it('round-trips a snapshot, including instance ids that are not file names', () => {
        writeSnapshot(dir, snapshot)

        expect(readSnapshot(dir)).toEqual(snapshot)
    })

    const legacy = {
        data: { schemaVersion: 1, accounts: [] },
        plans: [{ step: 'accounts' }],
    }

    it('round-trips the Pera 6 store beside the other stores', () => {
        const written = writeSnapshot(dir, { ...snapshot, legacy })

        expect(written).toContain('legacy/getLegacyData.json')
        expect(written).toContain('legacy/getMigrationPlans.json')
        expect(readSnapshot(dir)).toEqual({ ...snapshot, legacy })
    })

    it('reads back a snapshot with no MMKV instance', () => {
        const empty = { ...snapshot, mmkv: {} }
        writeSnapshot(dir, empty)

        expect(readSnapshot(dir)).toEqual(empty)
    })

    it('reads a directory holding only a Pera 6 store as empty app stores', () => {
        mkdirSync(join(dir, 'legacy'))
        writeFileSync(
            join(dir, 'legacy', 'getLegacyData.json'),
            serializeJson(legacy.data),
        )
        writeFileSync(
            join(dir, 'legacy', 'getMigrationPlans.json'),
            serializeJson(legacy.plans),
        )

        expect(readSnapshot(dir)).toEqual({
            mmkv: {},
            keychain: {},
            databaseSql: '',
            legacy,
        })
    })

    it('returns the written paths sorted and relative, one MMKV file per instance', () => {
        const written = writeSnapshot(dir, snapshot)

        expect(written).toEqual([
            'database.sql',
            'keychain.json',
            'mmkv/mmkv.default.json',
            'mmkv/weird%2Fid%20with%20spaces.json',
        ])
        expect(readdirSync(join(dir, 'mmkv')).sort()).toEqual([
            'mmkv.default.json',
            'weird%2Fid%20with%20spaces.json',
        ])
        expect(readFileSync(join(dir, 'database.sql'), 'utf8')).toBe(
            snapshot.databaseSql,
        )
    })
})
