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
import { migrationAccountKindOf } from '../migrationAccountKind'

const withCustody = (custody: unknown): WalletAccount =>
    ({ id: 'id', name: 'name', custody, chains: {} }) as WalletAccount

describe('migrationAccountKindOf', () => {
    it.each([
        [
            'a local account with no seed',
            { kind: 'local', seed: null },
            'single-key',
        ],
        [
            'a bip39 account',
            { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
            'hd',
        ],
        [
            'a post-quantum seed',
            { kind: 'local', seed: 'quantum' },
            'post-quantum',
        ],
        ['a hardware account', { kind: 'hardware' }, 'hardware'],
        ['a multisig account', { kind: 'multisig' }, 'multisig'],
        ['a watch account', { kind: 'watch' }, 'watch'],
    ])('names %s', (_label, custody, expected) => {
        expect(migrationAccountKindOf(withCustody(custody))).toBe(expected)
    })
})
