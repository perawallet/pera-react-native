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
import type { BackupPasskey } from '@perawallet/wallet-core-backup'
import {
    availableContactRow,
    availablePasskeyRow,
    contactRow,
    passkeyRow,
} from '../backupItemRows'

const PASSKEY: BackupPasskey = {
    credentialId: 'cred-1',
    origin: 'one.example',
    publicKeySpkiDer: '',
    createdAt: 1,
}

describe('backup item rows', () => {
    test('a contact row acts on the id, is tagged by address and keeps the contact for its avatar', () => {
        const contact = {
            id: 'id-A',
            address: '0xA',
            addresses: { evm: '0xA' },
            name: 'Alice',
        }

        expect(contactRow(contact)).toEqual({
            id: 'id-A',
            testIDSuffix: '0xA',
            title: 'Alice',
            subtitle: '0xA',
            contact,
        })
    })

    test('a contact only the backup holds has no contact to take an avatar from', () => {
        const row = availableContactRow({
            id: 'id-GONE',
            address: '0xG',
            name: 'Carol',
        })

        expect(row).toEqual({
            id: 'id-GONE',
            testIDSuffix: '0xG',
            title: 'Carol',
            subtitle: '0xG',
        })
    })

    test('a named passkey shows its origin below the name', () => {
        expect(passkeyRow({ ...PASSKEY, displayName: 'Laptop' })).toEqual({
            id: 'cred-1',
            testIDSuffix: 'cred-1',
            title: 'Laptop',
            subtitle: 'one.example',
        })
    })

    test('an unnamed passkey shows its origin once', () => {
        const row = passkeyRow(PASSKEY)

        expect(row.title).toBe('one.example')
        expect(row.subtitle).toBeUndefined()
    })

    test('a passkey only the backup holds shows its cached label', () => {
        expect(
            availablePasskeyRow({ credentialId: 'gone', label: 'Old laptop' }),
        ).toEqual({ id: 'gone', testIDSuffix: 'gone', title: 'Old laptop' })
    })
})
