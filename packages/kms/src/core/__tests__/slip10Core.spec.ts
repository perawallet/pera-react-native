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
import type {
    DeriveOptions,
    Key,
    KeyStoreAPI,
} from '@algorandfoundation/keystore-core'
import {
    KeyAccessError,
    KeyManagementError,
    MissingEntropyError,
} from '../../errors'
import {
    SeedScheme,
    SIGNING_ACCESS_DOMAIN,
    SLIP10_ED25519_DERIVED_KEY_TYPE,
} from '../../constants'
import { entropyChildMetadata } from '../../utils'
import { createKmsCore } from '../createKmsCore'
import type { KmsDerivationRequest } from '../types'

const FOREIGN_DOMAIN = 'evil.example'
const SEED_ID = 'seed-1'
const ENTROPY_ID = 'seed-1-entropy'
const CHILD_ID = 'seed-1-slip10'
const PATH = "m/44'/501'/0'/0'"
const PUBLIC_KEY = new Uint8Array(32).fill(0x11)

const request = (
    overrides: Partial<KmsDerivationRequest> = {},
): KmsDerivationRequest => ({
    scheme: { curve: 'ed25519', algorithm: 'eddsa', derivation: 'slip10' },
    path: PATH,
    id: CHILD_ID,
    ...overrides,
})

let keys: Key[]
const deriveFromSeed = vi.fn(
    async (parentId: string, path: string, opts?: DeriveOptions) => {
        keys = [
            ...keys,
            {
                id: opts!.id!,
                type: SLIP10_ED25519_DERIVED_KEY_TYPE,
                algorithm: 'EdDSA',
                extractable: false,
                publicKey: PUBLIC_KEY,
                metadata: {
                    storage: 'bytes',
                    parentKeyId: parentId,
                    path,
                    ...opts?.metadata,
                },
            },
        ]
        return opts!.id!
    },
)
const sign = vi.fn(async (_id: string, payload: Uint8Array) => payload)

const keyStore = () => ({ deriveFromSeed, sign }) as unknown as KeyStoreAPI

const makeCore = () => createKmsCore({ keyStore, keys: () => keys })

const derive = (
    overrides: Partial<KmsDerivationRequest> = {},
    domain = SIGNING_ACCESS_DOMAIN,
) => makeCore().deriveFromSeed(SEED_ID, request(overrides), domain)

const seedKey = (scheme: string = SeedScheme.Bip39): Key => ({
    id: SEED_ID,
    type: 'hd-root-key',
    algorithm: 'raw',
    extractable: true,
    metadata: { scheme },
})

const entropyKey = (): Key => ({
    id: ENTROPY_ID,
    type: 'secret-key',
    algorithm: 'raw',
    extractable: false,
    metadata: entropyChildMetadata(SEED_ID),
})

describe('createKmsCore SLIP-10', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        keys = [seedKey(), entropyKey()]
    })

    test("derives from the seed's entropy, records the seed as parent and reads nothing from params", async () => {
        const child = await derive({
            params: { mode: 'peikert', metadata: { account: 0 } },
        })

        expect(deriveFromSeed).toHaveBeenCalledWith(ENTROPY_ID, PATH, {
            algorithm: 'EdDSA',
            curve: 'ed25519',
            mode: 'slip10',
            id: CHILD_ID,
            metadata: { parentKeyId: SEED_ID },
        })
        expect(child).toEqual({ keyPairId: CHILD_ID, publicKey: PUBLIC_KEY })
    })

    test('re-deriving the same id and path never reopens the entropy', async () => {
        await derive()
        vi.clearAllMocks()

        const again = await derive()

        expect(again).toEqual({ keyPairId: CHILD_ID, publicKey: PUBLIC_KEY })
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test('the same id under another path is refused', async () => {
        await derive()
        vi.clearAllMocks()

        await expect(
            derive({ path: "m/44'/501'/1'/0'" }),
        ).rejects.toBeInstanceOf(KeyManagementError)
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test('an id that holds an XHD child is refused', async () => {
        keys = [
            ...keys,
            {
                id: CHILD_ID,
                type: 'hd-derived-ed25519',
                algorithm: 'EdDSA',
                extractable: false,
                publicKey: PUBLIC_KEY,
                metadata: { parentKeyId: SEED_ID, path: PATH },
            },
        ]

        await expect(derive()).rejects.toBeInstanceOf(KeyManagementError)
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test('throws KeyAccessError before the keystore is reached', async () => {
        await expect(derive({}, FOREIGN_DOMAIN)).rejects.toBeInstanceOf(
            KeyAccessError,
        )
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test.each([SeedScheme.Algo25, SeedScheme.Quantum])(
        'refuses a %s seed before any keystore call',
        async scheme => {
            keys = [seedKey(scheme), entropyKey()]

            await expect(derive()).rejects.toThrow(
                SLIP10_ED25519_DERIVED_KEY_TYPE,
            )
            expect(deriveFromSeed).not.toHaveBeenCalled()
        },
    )

    test.each([
        'm',
        'm/0',
        "m/44'/501'/0'/0",
        "m/44/501'/0'/0'",
        'm/44h/501h',
        "m//0'",
        "44'/501'",
        '',
    ])(
        'refuses the path "%s" before the seed is resolved',
        async path => {
            const resolveSeedKey = vi.fn(() => seedKey())
            const core = createKmsCore({
                keyStore,
                keys: () => keys,
                resolveSeedKey,
            })

            await expect(
                core.deriveFromSeed(
                    SEED_ID,
                    request({ path }),
                    SIGNING_ACCESS_DOMAIN,
                ),
            ).rejects.toBeInstanceOf(KeyManagementError)
            expect(resolveSeedKey).not.toHaveBeenCalled()
            expect(deriveFromSeed).not.toHaveBeenCalled()
        },
    )

    test('a wallet without entropy is reported as missing entropy', async () => {
        keys = [seedKey()]

        await expect(derive()).rejects.toBeInstanceOf(MissingEntropyError)
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test('unreadable entropy is reported as missing entropy', async () => {
        const core = createKmsCore({
            keyStore: () =>
                ({
                    deriveFromSeed,
                    secrets: {
                        get: async () => {
                            throw new Error('unreadable')
                        },
                    },
                }) as unknown as KeyStoreAPI,
            keys: () => keys,
        })

        await expect(
            core.deriveFromSeed(SEED_ID, request(), SIGNING_ACCESS_DOMAIN),
        ).rejects.toBeInstanceOf(MissingEntropyError)
        expect(deriveFromSeed).not.toHaveBeenCalled()
    })

    test("signs through the seed's ACL", async () => {
        const { keyPairId } = await derive()
        const payload = new Uint8Array([1, 2, 3])

        await expect(
            makeCore().sign(keyPairId, payload, FOREIGN_DOMAIN),
        ).rejects.toBeInstanceOf(KeyAccessError)
        expect(sign).not.toHaveBeenCalled()

        await makeCore().sign(keyPairId, payload, SIGNING_ACCESS_DOMAIN)
        expect(sign).toHaveBeenCalledWith(keyPairId, payload)
    })
})
