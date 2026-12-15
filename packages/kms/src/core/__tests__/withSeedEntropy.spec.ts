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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Key, KeyStoreAPI } from '@algorandfoundation/keystore-core'
import {
    BACKUP_ACCESS_DOMAIN,
    SeedScheme,
    SIGNING_ACCESS_DOMAIN,
} from '../../constants'
import { KeyAccessError, KeyManagementError } from '../../errors'
import { entropyChildMetadata } from '../../utils'
import { createKmsCore } from '../createKmsCore'

const SEED_ID = 'seed-1'
const ENTROPY_ID = 'seed-1-entropy'
const ENTROPY = [1, 2, 3, 4]

let stored: Uint8Array
let keys: Key[]
const get = vi.fn(async () => stored)

const seed = (metadata: Record<string, unknown> = {}): Key => ({
    id: SEED_ID,
    type: 'hd-root-key',
    algorithm: 'raw',
    extractable: true,
    metadata: { scheme: SeedScheme.Bip39, ...metadata },
})

const entropyRecord = (): Key => ({
    id: ENTROPY_ID,
    type: 'secret-key',
    algorithm: 'raw',
    extractable: false,
    metadata: entropyChildMetadata(SEED_ID),
})

const makeCore = (
    store: Partial<KeyStoreAPI> = { secrets: { get } as never },
) =>
    createKmsCore({
        keyStore: () => store as KeyStoreAPI,
        keys: () => keys,
    })

const isZeroed = () => stored.every(byte => byte === 0)

describe('withSeedEntropy', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        stored = Uint8Array.from(ENTROPY)
        keys = [seed(), entropyRecord()]
    })

    test('hands the entropy to the handler and zeroes it once the handler returns', async () => {
        const copy = await makeCore().withSeedEntropy(
            SEED_ID,
            SIGNING_ACCESS_DOMAIN,
            entropy => Array.from(entropy),
        )

        expect(get).toHaveBeenCalledWith(ENTROPY_ID)
        expect(copy).toEqual(ENTROPY)
        expect(isZeroed()).toBe(true)
    })

    test('zeroes the entropy when the handler throws', async () => {
        await expect(
            makeCore().withSeedEntropy(SEED_ID, SIGNING_ACCESS_DOMAIN, () => {
                throw new Error('handler failed')
            }),
        ).rejects.toThrow('handler failed')

        expect(isZeroed()).toBe(true)
    })

    test('refuses a domain the seed does not grant before reading anything', async () => {
        keys = [
            seed({
                pera: {
                    acl: [
                        {
                            domains: [BACKUP_ACCESS_DOMAIN],
                            permissions: ['read-private'],
                        },
                    ],
                },
            }),
            entropyRecord(),
        ]
        const handler = vi.fn()

        await expect(
            makeCore().withSeedEntropy(SEED_ID, SIGNING_ACCESS_DOMAIN, handler),
        ).rejects.toBeInstanceOf(KeyAccessError)
        expect(get).not.toHaveBeenCalled()
        expect(handler).not.toHaveBeenCalled()
    })

    test.each([
        ['the seed', () => [entropyRecord()]],
        ['its entropy record', () => [seed()]],
    ])('is null without %s', async (_missing, remaining) => {
        keys = remaining()
        const handler = vi.fn()

        await expect(
            makeCore().withSeedEntropy(SEED_ID, SIGNING_ACCESS_DOMAIN, handler),
        ).resolves.toBeNull()
        expect(handler).not.toHaveBeenCalled()
    })

    test('throws when the keystore cannot read secrets back', async () => {
        await expect(
            makeCore({}).withSeedEntropy(
                SEED_ID,
                SIGNING_ACCESS_DOMAIN,
                vi.fn(),
            ),
        ).rejects.toBeInstanceOf(KeyManagementError)
    })
})
