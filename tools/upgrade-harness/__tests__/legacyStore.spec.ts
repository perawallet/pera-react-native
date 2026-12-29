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
import type { CapturedLegacyStore } from '../../release-fixtures/snapshot'
import { legacySecretsOf, summarizeLegacyStore } from '../legacyStore'
import { summarizeSnapshot } from '../summary'

const read = { status: 'read', value: 'AQID' }
const absent = { status: 'absent' }
const failed = { status: 'failed', reason: 'locked' }

const account = (address: string, overrides: object = {}) => ({
    address,
    name: address,
    type: 'standard',
    preferredOrder: 0,
    isBackedUp: true,
    secretKey: absent as object,
    hdWalletId: null as string | null,
    ledger: null,
    joint: null as object | null,
    authAddress: null as string | null,
    ...overrides,
})

const wallet = (walletId: string, entropy: object = read) => ({
    walletId,
    name: null,
    entropy,
    keys: [],
})

const CREDENTIAL = Buffer.alloc(32, 7)

const passkey = (overrides: object = {}) => ({
    credentialId: CREDENTIAL.toString('base64url'),
    address: 'HD',
    siteUrl: 'https://example.com',
    userName: 'user',
    ...overrides,
})

const store = (data: {
    accounts?: object[]
    hdWallets?: object[]
    passkeys?: object[]
}): CapturedLegacyStore => ({
    data: { accounts: [], hdWallets: [], passkeys: [], ...data },
    plans: [],
})

const summaryOf = (accounts: object[], hdWallets: object[] = []) =>
    summarizeLegacyStore(store({ accounts, hdWallets })).accounts.map(
        ({ address, kind, canSign }) => ({ address, kind, canSign }),
    )

describe('summarizeLegacyStore', () => {
    it('names the kind each account imports as', () => {
        expect(
            summaryOf(
                [
                    account('ALGO25', { secretKey: read }),
                    account('HD', { hdWalletId: 'w1' }),
                    account('WATCH', { type: 'watch' }),
                    account('LEDGER', { type: 'ledger', ledger: {} }),
                    account('JOINT', {
                        type: 'joint',
                        joint: {
                            threshold: 2,
                            participants: ['ALGO25', 'HD', 'OTHER'],
                        },
                    }),
                    account('KEYLESS', { type: 'rekeyed' }),
                ],
                [wallet('w1')],
            ),
        ).toEqual([
            { address: 'ALGO25', kind: 'algo25', canSign: true },
            { address: 'HD', kind: 'hd', canSign: true },
            { address: 'WATCH', kind: 'watch', canSign: false },
            { address: 'LEDGER', kind: 'ledger', canSign: false },
            { address: 'JOINT', kind: 'joint', canSign: true },
            { address: 'KEYLESS', kind: 'watch', canSign: false },
        ])
    })

    it('leaves a joint account short of signers unable to sign', () => {
        expect(
            summaryOf([
                account('JOINT', {
                    joint: { threshold: 1, participants: ['OTHER'] },
                }),
            ]),
        ).toEqual([{ address: 'JOINT', kind: 'joint', canSign: false }])
    })

    // Importing one of these as a watch account would be the bug, so nothing is expected of it.
    it('leaves out an account whose key or entropy could not be read', () => {
        const legacy = store({
            accounts: [
                account('ALGO25', { secretKey: failed }),
                account('HD', { hdWalletId: 'w1' }),
            ],
            hdWallets: [wallet('w1', failed)],
        })

        expect(summarizeLegacyStore(legacy).accounts).toEqual([])
        expect(legacySecretsOf(legacy)).toEqual([
            { id: 'legacy/account-key/ALGO25', kind: 'algo25' },
            { id: 'legacy/hd-wallet/w1', kind: 'hd' },
        ])
    })

    it('keeps an account that needs no key when its key read failed', () => {
        expect(
            summaryOf([
                account('WATCH', { type: 'watch', secretKey: failed }),
                account('LEDGER', {
                    type: 'ledger',
                    ledger: {},
                    secretKey: failed,
                }),
                account('JOINT', {
                    type: 'joint',
                    joint: { threshold: 1, participants: ['OTHER'] },
                    secretKey: failed,
                }),
            ]),
        ).toEqual([
            { address: 'WATCH', kind: 'watch', canSign: false },
            { address: 'LEDGER', kind: 'ledger', canSign: false },
            { address: 'JOINT', kind: 'joint', canSign: false },
        ])
    })

    it('does not expect a rekeyed account to sign', () => {
        expect(
            summaryOf([
                account('ALGO25', { secretKey: read, authAddress: 'AUTH' }),
            ]),
        ).toEqual([{ address: 'ALGO25', kind: 'algo25', canSign: false }])
    })

    it('expects a passkey of an HD account under its standard base64 id', () => {
        const legacy = store({
            accounts: [
                account('HD', { hdWalletId: 'w1' }),
                account('ALGO25', { secretKey: read }),
            ],
            hdWallets: [wallet('w1')],
            passkeys: [
                passkey(),
                passkey({ address: 'ALGO25' }),
                passkey({ siteUrl: '' }),
                passkey({ userName: null }),
            ],
        })

        expect(summarizeLegacyStore(legacy).passkeyIds).toEqual([
            CREDENTIAL.toString('base64'),
        ])
    })

    it('holds one secret per account key and per HD wallet', () => {
        const summary = summarizeLegacyStore(
            store({
                accounts: [
                    account('ALGO25', { secretKey: read }),
                    account('WATCH', { type: 'watch' }),
                    account('HD', { hdWalletId: 'w1' }),
                ],
                hdWallets: [wallet('w1'), wallet('w2', absent)],
            }),
        )

        expect(summary.secretIds).toEqual([
            'legacy/account-key/ALGO25',
            'legacy/hd-wallet/w1',
        ])
        expect(summary.secretKinds).toEqual({
            'legacy/account-key/ALGO25': 'algo25',
            'legacy/hd-wallet/w1': 'hd',
        })
    })
})

describe('summarizeSnapshot of a device with a Pera 6 store', () => {
    const legacy = store({
        accounts: [
            account('ALGO25', { secretKey: read }),
            account('WATCH', { type: 'watch' }),
        ],
    })

    it('expects the accounts the store still has to hand over', () => {
        const summary = summarizeSnapshot({
            mmkv: {
                'mmkv.default': {
                    'accounts-store': JSON.stringify({
                        version: 7,
                        state: {
                            accounts: [
                                {
                                    id: '1',
                                    custody: { kind: 'watch' },
                                    chains: { algorand: { address: 'WATCH' } },
                                },
                            ],
                        },
                    }),
                },
            },
            keychain: {},
            databaseSql: '',
            legacy,
        })

        expect(summary.accounts.map(held => held.address)).toEqual([
            'WATCH',
            'ALGO25',
        ])
        expect(summary.secretIds).toEqual(['legacy/account-key/ALGO25'])
    })
})
