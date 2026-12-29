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

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_ENV } from '../drivers/contract'
import { writeSnapshot } from '../snapshot'
import type { CapturedSnapshot } from '../snapshot'
import { dumpSqlite } from '../sqlDump'

const SEED: CapturedSnapshot = {
    mmkv: {
        'mmkv.default': { 'accounts-store': '{}', count: 2 },
        'weird/id': { bytes: { $base64: 'AQID' } },
    },
    keychain: {
        'app-secret': { username: 'master', password: 'aa', options: {} },
    },
    databaseSql: [
        'BEGIN TRANSACTION;',
        'CREATE TABLE t (id INTEGER);',
        'INSERT INTO "t" VALUES(7);',
        'COMMIT;',
        '',
    ].join('\n'),
}

let root: string | undefined

/** A driver run's stand-ins, seeded from `SEED` when `isSeeded`. */
const driverRun = async (isSeeded: boolean) => {
    root = mkdtempSync(join(tmpdir(), 'capture-seed-spec-'))
    const seedDir = join(root, 'seed')
    writeSnapshot(seedDir, SEED)
    const request = join(root, 'request.json')
    writeFileSync(
        request,
        JSON.stringify({
            outDir: join(root, 'out'),
            ...(isSeeded ? { seedDir } : {}),
        }),
    )
    vi.stubEnv(REQUEST_ENV, request)
    vi.resetModules()
    return {
        out: join(root, 'out'),
        mmkv: await import('../drivers/chain-canary21/standIns/mmkv'),
        recorder: await import('../drivers/chain-canary21/standIns/recorder'),
        sqlite: await import('../drivers/chain-canary21/standIns/expoSqlite'),
    }
}

afterEach(() => {
    vi.unstubAllEnvs()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
})

describe('a capture seeded from an older set', () => {
    it('reads the older state and keeps what the boot does not rewrite', async () => {
        const { out, mmkv, recorder, sqlite } = await driverRun(true)

        const instance = mmkv.createMMKV({ id: 'weird/id' })
        expect(new Uint8Array(instance.getBuffer('bytes')!)).toEqual(
            new Uint8Array([1, 2, 3]),
        )
        mmkv.createMMKV().set('count', 3)
        const database = await sqlite.openDatabaseAsync('pera.db')
        await expect(database.getAllAsync('SELECT id FROM t')).resolves.toEqual(
            [{ id: 7 }],
        )
        sqlite.closeAllDatabases()

        expect(recorder.recordedOutput()).toEqual({
            mmkv: {
                ...SEED.mmkv,
                'mmkv.default': { 'accounts-store': '{}', count: 3 },
            },
            keychain: SEED.keychain,
        })
        expect(dumpSqlite(join(out, 'sqlite', 'pera.db'))).toContain(
            'INSERT INTO "t" VALUES(7);',
        )
    })

    it('starts empty when the request names no seed', async () => {
        const { mmkv, recorder } = await driverRun(false)

        expect(mmkv.createMMKV().getAllKeys()).toEqual([])
        expect(recorder.recordedOutput()).toEqual({ mmkv: {}, keychain: {} })
    })
})
