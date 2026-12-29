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
import type { CapturedSnapshot } from '../../release-fixtures/snapshot'
import { advancedMarkers } from '../markers'

const ledger = (modules: Record<string, number>): string =>
    JSON.stringify(
        Object.fromEntries(
            Object.entries(modules).map(([module, id]) => [
                module,
                { id, name: 'n', appliedAt: 'x' },
            ]),
        ),
    )

const snapshot = (input: {
    tags?: string[]
    stores?: Record<string, number>
    modules?: Record<string, number>
}): CapturedSnapshot => ({
    mmkv: {
        'mmkv.default': Object.fromEntries(
            Object.entries(input.stores ?? {}).map(([name, version]) => [
                name,
                JSON.stringify({ state: {}, version }),
            ]),
        ),
        'pera-provider-migrations': {
            '@algorandfoundation/provider-migrations': ledger(
                input.modules ?? {},
            ),
        },
    },
    keychain: {},
    databaseSql: [
        'BEGIN TRANSACTION;',
        'CREATE TABLE __drizzle_migrations (id INTEGER, tag TEXT);',
        ...(input.tags ?? []).map(
            (tag, index) =>
                `INSERT INTO "__drizzle_migrations" VALUES(${index + 1},'${tag}',1);`,
        ),
        'COMMIT;',
    ].join('\n'),
})

describe('advancedMarkers', () => {
    it('reports a new migration row, a store version that rose and ledger revisions gained', () => {
        const before = snapshot({
            tags: ['0000_a'],
            stores: { 'accounts-store': 6 },
            modules: { 'com.perawallet.wallet/keystore-repairs': 4 },
        })
        const after = snapshot({
            tags: ['0000_a', '0001_b'],
            stores: { 'accounts-store': 7 },
            modules: { 'com.perawallet.wallet/keystore-repairs': 6 },
        })

        expect(advancedMarkers(before, after)).toEqual([
            { mechanism: 'sqlite', migrationId: null },
            { mechanism: 'persisted-store', migrationId: 'accounts-store/v7' },
            { mechanism: 'keystore', migrationId: 'keystore-repairs/5' },
            { mechanism: 'keystore', migrationId: 'keystore-repairs/6' },
        ])
    })

    it('reports nothing when nothing moved', () => {
        const state = snapshot({
            tags: ['0000_a'],
            stores: { 'accounts-store': 7 },
            modules: { '@algorandfoundation/react-native-keystore': 2 },
        })

        expect(advancedMarkers(state, state)).toEqual([])
    })

    it('does not count a store that did not exist before', () => {
        expect(
            advancedMarkers(snapshot({}), snapshot({ stores: { fresh: 3 } })),
        ).toEqual([])
    })
})

const legacy = {
    data: { accounts: [], hdWallets: [], passkeys: [] },
    plans: [],
}

const withSteps = (
    steps: Record<string, number>,
    state: CapturedSnapshot = snapshot({}),
): CapturedSnapshot => ({
    ...state,
    mmkv: {
        ...state.mmkv,
        'mmkv.default': { 'legacy-migration-steps': JSON.stringify(steps) },
    },
})

describe('advancedMarkers of a Pera 6 import', () => {
    it('reports each import step whose version rose', () => {
        const before = withSteps({ accounts: 2, contacts: 2 })
        const after = withSteps({ accounts: 3, contacts: 2, auth: 1 })

        expect(advancedMarkers(before, after)).toEqual([
            {
                mechanism: 'legacy-import',
                migrationId: 'legacy-import/accounts/v3',
            },
            {
                mechanism: 'legacy-import',
                migrationId: 'legacy-import/auth/v1',
            },
        ])
    })

    it('reports the store wipe once the store is gone', () => {
        const before = { ...snapshot({}), legacy }

        expect(advancedMarkers(before, snapshot({}))).toEqual([
            { mechanism: 'legacy-wipe', migrationId: 'legacy-wipe/store' },
        ])
        expect(advancedMarkers(before, before)).toEqual([])
    })
})
