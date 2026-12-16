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

import { describe, expect, it } from 'vitest'
import {
    callPath,
    keyShape,
    keychainReadSite,
    KEYCHAIN_FAULT_CODES,
    sqlStatementShape,
    writeSite,
} from '../sites'

describe('keyShape', () => {
    it('replaces ids and long runs', () => {
        expect(
            keyShape('k/0b1d6f2e-8c3a-4b5d-9e7f-123456789abc-acc0-idx0-dt9'),
        ).toBe('k/<id>-acc0-idx0-dt9')
        expect(keyShape('a'.repeat(43) + '=')).toBe('<id>')
    })

    it('leaves a package name alone', () => {
        expect(keyShape('@algorandfoundation/provider-migrations')).toBe(
            '@algorandfoundation/provider-migrations',
        )
    })
})

describe('sqlStatementShape', () => {
    it.each([
        ['INSERT INTO `accounts` (a) VALUES (1)', 'INSERT accounts'],
        ['update "settings" set a = 1', 'UPDATE settings'],
        ['DELETE FROM [t] WHERE 1', 'DELETE t'],
        ['CREATE TABLE IF NOT EXISTS foo (a)', 'CREATE foo'],
        ['-- note\nINSERT OR REPLACE INTO x VALUES (1)', 'INSERT x'],
        ['INSERT INTO a VALUES (1); DELETE FROM b', 'INSERT a'],
    ])('shapes %s', (sql, shape) => {
        expect(sqlStatementShape(sql)).toBe(shape)
    })

    it.each(['BEGIN', 'COMMIT', 'SELECT * FROM a', 'BEGIN; INSERT INTO a'])(
        'ignores %s',
        sql => {
            expect(sqlStatementShape(sql)).toBeNull()
        },
    )
})

describe('write and read sites', () => {
    it('names what a write touches', () => {
        expect(
            writeSite({ store: 'mmkv', instance: 'm', key: 'k/x', op: 'set' }),
        ).toBe('mmkv/m/k/x:set')
        expect(
            writeSite({ store: 'keychain', service: 's', op: 'reset' }),
        ).toBe('keychain/s:reset')
        expect(
            writeSite({ store: 'sqlite', file: 'db', statement: 'INSERT a' }),
        ).toBe('sqlite/db/INSERT a')
        expect(keychainReadSite('s')).toBe('keychain/s:read')
    })

    it('maps each reason to a code', () => {
        expect(KEYCHAIN_FAULT_CODES).toEqual({
            locked: '-25308',
            unavailable: '-34018',
            corrupt: '-26275',
        })
    })
})

describe('callPath', () => {
    const root = '/repo'
    const stack = [
        'Error',
        '    at probe (/repo/apps/mobile/src/__upgrade__/faults/probe.ts:10:5)',
        '    at readValue (/repo/packages/shared/src/migration/read-result.ts:3:1)',
        '    at read (/repo/node_modules/.pnpm/x/node_modules/x/index.js:1:1)',
        '    at read (/repo/extensions/a/src/a.ts:20:3)',
        '    at async run (file:///repo/extensions/a/src/b.ts:7:9)',
        '    at async Object.up (/repo/extensions/c/src/c.ts:1:1)',
        '    at async d (/repo/extensions/d/src/d.ts:2:2)',
        '    at /elsewhere/e.ts:1:1',
    ].join('\n')

    it('keeps the innermost three repo frames outside node_modules, probe and kit', () => {
        const result = callPath(stack, root)

        expect(result.site).toBe(
            'extensions/a/src/a.ts:20 < extensions/a/src/b.ts:7 < extensions/c/src/c.ts:1',
        )
        expect(result.frame).toBe('extensions/a/src/a.ts:20 (read)')
        expect(result.repoFiles).toEqual([
            'extensions/a/src/a.ts',
            'extensions/a/src/b.ts',
            'extensions/c/src/c.ts',
            'extensions/d/src/d.ts',
        ])
    })
})
