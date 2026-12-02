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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    KeystoreDiagnostics,
    KeystoreRecordDiagnostic,
} from '@perawallet/wallet-extension-provider'
import { diagnoseAccounts } from '../diagnoseAccounts'

const record = (
    overrides: Partial<KeystoreRecordDiagnostic> & { id: string },
): KeystoreRecordDiagnostic => ({
    type: null,
    scheme: null,
    parentKeyId: null,
    isEntropy: false,
    storage: 'bytes',
    hasMaterial: true,
    doesMaterialOpen: true,
    materialLength: null,
    ...overrides,
})

const SEED = record({ id: 'seed-1', type: 'hd-root-key', scheme: 'bip39' })
const CHILD = record({
    id: 'child-1',
    type: 'hd-derived-ed25519',
    parentKeyId: 'seed-1',
    hasMaterial: false,
    doesMaterialOpen: null,
})
const ENTROPY = record({
    id: 'entropy-1',
    type: 'secret-key',
    parentKeyId: 'seed-1',
    isEntropy: true,
})

const keystore = (
    records: KeystoreRecordDiagnostic[],
    flatRecords: KeystoreDiagnostics['flatRecords'] = [],
): KeystoreDiagnostics => ({
    masterKey: 'readable',
    records,
    flatRecords,
    undecodableIds: [],
    ledger: {},
    declined: {},
})

const hdAccount = {
    id: 'account-1',
    custody: {
        kind: 'local',
        seed: 'bip39',
        hd: { account: 0, keyIndex: 0 },
    },
    chains: { algorand: { address: 'ADDR', keyPairId: 'child-1' } },
} as unknown as WalletAccount

const verdictFor = (
    records: KeystoreRecordDiagnostic[],
    flatRecords?: KeystoreDiagnostics['flatRecords'],
) => diagnoseAccounts([hdAccount], keystore(records, flatRecords))[0]

describe('diagnoseAccounts', () => {
    it('passes an HD account whose key, seed and entropy are all held', () => {
        expect(verdictFor([SEED, CHILD, ENTROPY]).verdict).toBe('ok')
    })

    it.each([
        ['key-record-missing', [SEED, ENTROPY]],
        ['seed-record-missing', [CHILD, ENTROPY]],
        ['seed-not-recognised', [{ ...SEED, scheme: null }, CHILD, ENTROPY]],
        ['entropy-record-missing', [SEED, CHILD]],
        [
            'entropy-material-unreadable',
            [SEED, CHILD, { ...ENTROPY, doesMaterialOpen: false }],
        ],
    ] as const)('reports %s', (verdict, records) => {
        expect(verdictFor([...records]).verdict).toBe(verdict)
    })

    it('points at an old-layout record holding the missing entropy', () => {
        const result = verdictFor(
            [SEED, CHILD],
            [
                {
                    storageKey: 'entropy-old',
                    doesOpen: true,
                    type: 'secret-key',
                    parentKeyId: 'seed-1',
                    isEntropy: true,
                    hasOwnMaterial: true,
                    hasNestedMaterial: false,
                    hasSplitRecord: false,
                },
            ],
        )

        expect(result.verdict).toBe('entropy-record-missing')
        expect(result.strandedEntropyKeys).toEqual(['entropy-old'])
    })
})
