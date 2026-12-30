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

// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { Key } from '@algorandfoundation/keystore-core'
import { SeedScheme } from '../../constants'

let keys: Key[]
const remove = vi.fn(async (id: string) => {
    keys = keys.filter(k => k.id !== id)
})

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ key: { store: { remove } } }),
    getKeystoreStore: () => ({
        get state() {
            return { keys, status: 'idle' as const }
        },
        subscribe: () => ({ unsubscribe: () => {} }),
    }),
}))

import { kmsCore } from '../../core/kmsCore'
import { useKMS } from '../useKMS'

const seed = (id: string, expiresAt: string): Key => ({
    id,
    type: 'seed',
    algorithm: 'raw',
    extractable: true,
    metadata: { scheme: SeedScheme.Bip39, pera: { expiresAt } },
})

const child = (id: string, parentKeyId: string): Key => ({
    id,
    type: 'ed25519',
    algorithm: 'EdDSA',
    extractable: false,
    metadata: { parentKeyId },
})

describe.each([
    ['kmsCore.getKey', () => kmsCore.getKey],
    ['useKMS().getKey', () => renderHook(() => useKMS()).result.current.getKey],
])('an expired seed through %s', (_name, getKeyFrom) => {
    beforeEach(() => {
        vi.clearAllMocks()
        keys = [
            seed('expired', '2000-01-01T00:00:00.000Z'),
            child('expired-child', 'expired'),
            seed('sibling', '2999-01-01T00:00:00.000Z'),
        ]
    })

    test.each(['expired', 'expired-child'])(
        'gives null for %s and removes the seed alone',
        id => {
            const getKey = getKeyFrom()

            expect(getKey(id)).toBeNull()
            expect(remove).toHaveBeenCalledExactlyOnceWith('expired')
            expect(keys.map(k => k.id)).toEqual(['expired-child', 'sibling'])
            expect(getKey('sibling')?.id).toBe('sibling')
        },
    )
})
