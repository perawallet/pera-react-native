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

import { createCipheriv, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    masterKeyOf,
    readSnapshotRecords,
} from '../../release-fixtures/keystoreRecords'
import { readSnapshot } from '../../release-fixtures/snapshot'
import type { CapturedSnapshot } from '../../release-fixtures/snapshot'
import {
    VOLATILE_STATE,
    diffSnapshots,
    isVolatile,
    removedSecretIds,
} from '../stateDiff'

const SET = resolve(
    import.meta.dirname,
    '../../../release-fixtures/v8.0.0/ios/mix',
)

const sql = (rows: string): string =>
    `PRAGMA foreign_keys=OFF;\nBEGIN TRANSACTION;\nCREATE TABLE a (id INTEGER);\n${rows}COMMIT;\n`

const empty = (): CapturedSnapshot => ({
    mmkv: {},
    keychain: {},
    databaseSql: sql(''),
})

describe('diffSnapshots', () => {
    it('reports added, removed and changed locations in every store', () => {
        const before: CapturedSnapshot = {
            mmkv: { 'mmkv.default': { a: '1', gone: 'x', same: 's' } },
            keychain: {
                svc: { username: 'u', password: 'p', options: {} },
            },
            databaseSql: sql('INSERT INTO "a" VALUES(1);\n'),
        }
        const after: CapturedSnapshot = {
            mmkv: { 'mmkv.default': { a: '2', fresh: 'y', same: 's' } },
            keychain: {},
            databaseSql: sql(
                'INSERT INTO "a" VALUES(1);\nINSERT INTO "a" VALUES(2);\n',
            ),
        }

        expect(diffSnapshots(before, after)).toEqual([
            { location: 'keychain/svc', change: 'removed' },
            { location: 'mmkv/mmkv.default/a', change: 'changed' },
            { location: 'mmkv/mmkv.default/fresh', change: 'added' },
            { location: 'mmkv/mmkv.default/gone', change: 'removed' },
            { location: 'sqlite/a', change: 'changed' },
        ])
    })

    it('reports nothing for equal snapshots', () => {
        expect(diffSnapshots(empty(), empty())).toEqual([])
    })

    it('treats a snapshot launch counter as volatile', () => {
        expect(VOLATILE_STATE.length).toBeGreaterThan(0)
        expect(isVolatile('mmkv/mmkv.default/migration:x::launches')).toBe(true)
        expect(isVolatile('mmkv/mmkv.default/accounts-store')).toBe(false)
    })
})

const seal = (masterKeyHex: string, plaintext: string): string => {
    const iv = randomBytes(12)
    const cipher = createCipheriv(
        'aes-256-gcm',
        Buffer.from(masterKeyHex, 'hex'),
        iv,
    )
    const body = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
    ])
    return JSON.stringify({
        iv: iv.toString('base64'),
        content: Buffer.concat([body, cipher.getAuthTag()]).toString('base64'),
    })
}

const clone = (snapshot: CapturedSnapshot): CapturedSnapshot =>
    JSON.parse(JSON.stringify(snapshot)) as CapturedSnapshot

describe('removedSecretIds', () => {
    const before = readSnapshot(SET)
    const flat = readSnapshotRecords(before).find(
        record => record.layout === 'flat',
    )!

    it('finds nothing when the before state has no readable master key', () => {
        const unreadable = clone(before)
        delete unreadable.keychain['app-secret']

        expect(removedSecretIds(unreadable, clone(before))).toEqual([])
    })

    it('finds nothing when the snapshot is unchanged', () => {
        expect(removedSecretIds(before, clone(before))).toEqual([])
    })

    it('does not count a flat record moved to k/ and m/ as removed', () => {
        const after = clone(before)
        const keystore = after.mmkv.keystore
        const masterKeyHex = after.keychain['app-secret'].password
        expect(masterKeyOf(after.keychain)).toHaveLength(32)
        for (const name of Object.keys(keystore)) {
            if (name === flat.id) delete keystore[name]
        }
        keystore[`k/${flat.id}`] = JSON.stringify({
            id: flat.id,
            type: flat.type,
            metadata: flat.metadata,
        })
        keystore[`m/${flat.id}`] = seal(
            masterKeyHex,
            Buffer.from(flat.secret!).toString('base64'),
        )

        expect(
            readSnapshotRecords(after).find(r => r.id === flat.id)?.layout,
        ).toBe('split')
        expect(removedSecretIds(before, after)).toEqual([])
    })

    it('counts a dropped m/ entry and a removed Keychain service', () => {
        const after = clone(before)
        const split = readSnapshotRecords(before).find(
            record => record.layout === 'split' && record.secret !== undefined,
        )!
        delete after.mmkv.keystore[`m/${split.id}`]
        const withoutKeychain = clone(before)
        withoutKeychain.keychain = {}

        expect(removedSecretIds(before, after)).toEqual([split.id])
        expect(removedSecretIds(before, withoutKeychain)).toContain(
            'keychain/app-secret',
        )
    })
})

describe('a Pera 6 store', () => {
    const read = { status: 'read', value: 'AQID' }
    const legacy = {
        data: {
            accounts: [{ address: 'A', secretKey: read }],
            hdWallets: [{ walletId: 'w1', entropy: { status: 'failed' } }],
            passkeys: [],
        },
        plans: [],
    }
    const imported = readSnapshot(SET)
    const before = { ...imported, legacy }

    it('lists every secret of a wiped store as removed, read or not', () => {
        expect(removedSecretIds(before, imported)).toEqual([
            'legacy/account-key/A',
            'legacy/hd-wallet/w1',
        ])
        expect(removedSecretIds(before, clone(before))).toEqual([])
    })

    it('reports both of its files as locations', () => {
        expect(diffSnapshots(before, imported)).toEqual([
            { location: 'legacy/getLegacyData', change: 'removed' },
            { location: 'legacy/getMigrationPlans', change: 'removed' },
        ])
        expect(diffSnapshots(imported, imported)).toEqual([])
    })
})
