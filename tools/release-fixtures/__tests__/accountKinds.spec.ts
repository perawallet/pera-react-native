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
    ACCOUNTS_STORE_KEY,
    accountKindsOf,
    accountsOf,
    readAccountsBlob,
} from '../accountKinds'
import type { KeystoreRecord } from '../keystoreRecords'
import type { CapturedSnapshot } from '../snapshot'

const snapshotWithStore = (raw: string): CapturedSnapshot => ({
    mmkv: { 'mmkv.default': { [ACCOUNTS_STORE_KEY]: raw } },
    keychain: {},
    databaseSql: '',
})

const snapshotOf = (custodies: unknown[]): CapturedSnapshot =>
    snapshotWithStore(
        JSON.stringify({
            state: {
                accounts: custodies.map((custody, index) => ({
                    id: `id-${index}`,
                    custody,
                    chains: { algorand: { address: `ADDR${index}` } },
                })),
            },
            version: 3,
        }),
    )

const record = (type: string | undefined): KeystoreRecord =>
    ({ type }) as KeystoreRecord

describe('accountKindsOf', () => {
    it('maps each custody to its kind, in ACCOUNT_KINDS order', () => {
        const snapshot = snapshotOf([
            { kind: 'multisig' },
            { kind: 'hardware' },
            { kind: 'watch' },
            { kind: 'local', seed: null },
            { kind: 'local', seed: 'bip39' },
        ])

        expect(accountKindsOf(snapshot, [])).toEqual([
            'hd',
            'algo25',
            'watch',
            'ledger',
            'joint',
        ])
    })

    it('adds passkey for a derived P-256 keystore record, not for an account', () => {
        const snapshot = snapshotOf([{ kind: 'local', seed: 'bip39' }])

        expect(accountKindsOf(snapshot, [record('xhd-derived-p256')])).toEqual([
            'hd',
            'passkey',
        ])
        expect(accountKindsOf(snapshot, [record('ed25519')])).toEqual(['hd'])
    })

    it('ignores a custody it does not recognise and an absent store', () => {
        expect(
            accountKindsOf(
                snapshotOf([{ kind: 'local', seed: 'other' }, null]),
                [],
            ),
        ).toEqual([])
        expect(
            accountKindsOf({ mmkv: {}, keychain: {}, databaseSql: '' }, []),
        ).toEqual([])
    })
})

describe('accountsOf', () => {
    it('reads id, address, kind and key pair id of each account', () => {
        const snapshot = snapshotWithStore(
            JSON.stringify({
                state: {
                    accounts: [
                        {
                            id: 'a',
                            custody: { kind: 'local', seed: 'bip39' },
                            chains: {
                                algorand: { address: 'AAA', keyPairId: 'k-1' },
                            },
                        },
                        {
                            id: 'b',
                            custody: { kind: 'watch' },
                            chains: { algorand: { address: 'BBB' } },
                        },
                    ],
                },
                version: 7,
            }),
        )

        expect(accountsOf(snapshot)).toEqual([
            { id: 'a', address: 'AAA', kind: 'hd', keyPairId: 'k-1' },
            { id: 'b', address: 'BBB', kind: 'watch', keyPairId: null },
        ])
    })

    it('leaves out an account with no Algorand address or an unknown custody', () => {
        const snapshot = snapshotWithStore(
            JSON.stringify({
                state: {
                    accounts: [
                        { id: 'a', custody: { kind: 'watch' }, chains: {} },
                        {
                            id: 'b',
                            custody: { kind: 'other' },
                            chains: { algorand: { address: 'BBB' } },
                        },
                    ],
                },
                version: 7,
            }),
        )

        expect(accountsOf(snapshot)).toEqual([])
        expect(accountsOf({ mmkv: {}, keychain: {}, databaseSql: '' })).toEqual(
            [],
        )
    })
})

describe('readAccountsBlob', () => {
    it('throws on a blob that is not { state, version }', () => {
        expect(() =>
            readAccountsBlob(snapshotWithStore(JSON.stringify({ state: {} }))),
        ).toThrow(/not a \{ state, version \} blob/)
    })
})
