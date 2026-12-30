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
import type { Key } from '@algorandfoundation/keystore-core'
import {
    BACKUP_ACCESS_DOMAIN,
    SeedScheme,
    SIGNING_ACCESS_DOMAIN,
} from '../../constants'
import { KeyAccessError } from '../../errors'
import { AccessControlPermission } from '../../models'
import { canAccess, checkAccess } from '../access'

const makeKey = (
    acl?: { domains: string[]; permissions: string[] }[],
): Key => ({
    id: 'key-1',
    type: 'seed',
    algorithm: 'raw',
    extractable: true,
    metadata: {
        scheme: SeedScheme.Algo25,
        pera: acl !== undefined ? { acl } : {},
    },
})

const granting = (domain: string, permission: AccessControlPermission): Key =>
    makeKey([{ domains: [domain], permissions: [permission] }])

describe('checkAccess', () => {
    test('allows access when ACL grants ReadPrivate for domain', () => {
        const key = granting('test-domain', AccessControlPermission.ReadPrivate)

        expect(() => checkAccess(key, 'test-domain')).not.toThrow()
    })

    test('throws KeyAccessError when ACL denies access for domain', () => {
        const key = granting(
            'other-domain',
            AccessControlPermission.ReadPrivate,
        )

        expect(() => checkAccess(key, 'test-domain')).toThrow(KeyAccessError)
    })

    test('throws KeyAccessError when ACL lacks ReadPrivate permission', () => {
        const key = granting('test-domain', AccessControlPermission.ReadPublic)

        expect(() => checkAccess(key, 'test-domain')).toThrow(KeyAccessError)
    })

    test('fails closed for a foreign domain when key has no ACL metadata', () => {
        expect(() => checkAccess(makeKey(), 'test-domain')).toThrow(
            KeyAccessError,
        )
    })

    test('fails closed for a foreign domain when key has empty ACL', () => {
        expect(() => checkAccess(makeKey([]), 'test-domain')).toThrow(
            KeyAccessError,
        )
    })

    // Existing seeds (empty/absent ACL) must keep working for the wallet's own
    // signing and backup flows.
    test('grants the wallet own-origin domains by default when no ACL is set', () => {
        for (const key of [makeKey(), makeKey([])]) {
            expect(() =>
                checkAccess(key, SIGNING_ACCESS_DOMAIN),
            ).not.toThrow()
            expect(() => checkAccess(key, BACKUP_ACCESS_DOMAIN)).not.toThrow()
        }
    })
})

describe('canAccess', () => {
    test('answers what checkAccess enforces, without throwing', () => {
        const granted = granting(
            'test-domain',
            AccessControlPermission.ReadPrivate,
        )
        const denied = granting(
            'other-domain',
            AccessControlPermission.ReadPrivate,
        )

        expect(canAccess(granted, 'test-domain')).toBe(true)
        expect(canAccess(denied, 'test-domain')).toBe(false)
    })
})
