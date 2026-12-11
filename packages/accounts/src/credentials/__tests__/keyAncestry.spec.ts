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

import { describe, expect, test } from 'vitest'
import type { PreservedAccountRecord } from '../../models'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import type { KeystoreSnapshot } from '../credentialScheme'
import { accountKeyIds, heldKeyIds, keyAncestors } from '../keyAncestry'

const keys = [
    { id: 'seed', type: 'seed', metadata: {} },
    { id: 'key-1', type: 'ed25519', metadata: { parentKeyId: 'seed' } },
    { id: 'key-10', type: 'ed25519', metadata: { parentKeyId: 'seed' } },
    { id: 'other-seed', type: 'seed', metadata: {} },
    {
        id: 'other-key',
        type: 'ed25519',
        metadata: { parentKeyId: 'other-seed' },
    },
] as unknown as KeystoreSnapshot

const accountOf = (keyPairId: string) =>
    buildTestAccount(
        TEST_CUSTODY.hd,
        { [FAKE_CHAIN_ID]: { address: `ADDR-${keyPairId}`, keyPairId } },
        { id: `acc-${keyPairId}` },
    )

const preservedNaming = (keyId: string): PreservedAccountRecord => ({
    raw: JSON.stringify({ keyPairId: keyId }),
    storedVersion: 6,
    reason: 'undecodable',
})

describe('keyAncestors', () => {
    test('includes each key and every parent above it', () => {
        expect([...keyAncestors(['key-1'], keys)].sort()).toEqual([
            'key-1',
            'seed',
        ])
    })
})

describe('accountKeyIds', () => {
    test('lists the key every chain entry holds', () => {
        expect(accountKeyIds([accountOf('key-1')])).toEqual(['key-1'])
    })
})

describe('heldKeyIds', () => {
    test('holds the keys an account names with their seed', () => {
        const held = heldKeyIds(
            { accounts: [accountOf('key-1')], preservedRecords: [] },
            keys,
        )

        expect([...held].sort()).toEqual(['key-1', 'seed'])
    })

    test('holds a key a preserved record names, and its seed', () => {
        const held = heldKeyIds(
            { accounts: [], preservedRecords: [preservedNaming('other-key')] },
            keys,
        )

        expect([...held].sort()).toEqual(['other-key', 'other-seed'])
    })

    test('does not hold key-10 because a record names key-1', () => {
        const held = heldKeyIds(
            { accounts: [], preservedRecords: [preservedNaming('key-1')] },
            keys,
        )

        expect(held.has('key-10')).toBe(false)
    })

    test('holds nothing when nothing names a key', () => {
        expect(
            heldKeyIds({ accounts: [], preservedRecords: [] }, keys).size,
        ).toBe(0)
    })
})
