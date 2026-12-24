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

import { beforeEach, describe, expect, it, vi } from 'vitest'

// Standard base64, matching `@scure/base`'s `base64` — restated locally rather
// than imported so this package needs no bundler-visible dependency for it.
const base64 = {
    encode: (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)),
    decode: (value: string): Uint8Array =>
        Uint8Array.from(atob(value), char => char.charCodeAt(0)),
}

const MASTER_KEY = Buffer.alloc(32, 7)
const IV_LENGTH = 12

const mocks = vi.hoisted(() => {
    // Restated rather than imported: the real keystore barrel pulls
    // react-native-mmkv, which has no loadable build here. Source and test
    // both resolve this class through the module mock, so the `instanceof`
    // branch is still what's under test.
    class MasterKeyNotFoundError extends Error {
        constructor() {
            super('Master key not found')
            this.name = 'MasterKeyNotFoundError'
        }
    }

    const store = new Map<string, string>()

    return {
        readMasterKey: vi.fn(),
        isMasterKeyReadError: vi.fn(),
        masterKeyDeferReason: vi.fn(),
        store,
        storage: {
            getAllKeys: () => [...store.keys()],
            getString: (key: string) => store.get(key),
            set: (key: string, value: string) => store.set(key, value),
        },
        openData: vi.fn(
            async (
                subtle: SubtleCrypto,
                key: Uint8Array,
                payload: string,
            ): Promise<string> => {
                const { iv, content } = JSON.parse(payload)
                return new TextDecoder().decode(
                    await subtle.decrypt(
                        { name: 'AES-GCM', iv: base64.decode(iv) },
                        await subtle.importKey(
                            'raw',
                            key,
                            { name: 'AES-GCM' },
                            false,
                            ['decrypt'],
                        ),
                        base64.decode(content),
                    ),
                )
            },
        ),
        warn: vi.fn(),
        error: vi.fn(),
        MasterKeyNotFoundError,
    }
})

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    readMasterKey: mocks.readMasterKey,
    storage: mocks.storage,
    MasterKeyNotFoundError: mocks.MasterKeyNotFoundError,
    METADATA_PREFIX: 'k/',
    MATERIAL_PREFIX: 'm/',
    // canary.14's codecs, restated over the same primitives for the same
    // reason as the class above. `decode` reads the `{$u8}` metadata the
    // Keychain driver writes into `k/`; `openData` unseals `m/`.
    decode: (data: string) =>
        JSON.parse(data, (_k, value) =>
            value && typeof value === 'object' && typeof value.$u8 === 'string'
                ? base64.decode(value.$u8)
                : value,
        ),
    openData: mocks.openData,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    isMasterKeyReadError: mocks.isMasterKeyReadError,
    keystoreSubtle: globalThis.crypto.subtle,
    masterKeyDeferReason: mocks.masterKeyDeferReason,
    PASSKEY_MAIN_KEY_SCHEME: 'pbkdf2-p256',
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { warn: mocks.warn, error: mocks.error },
}))

import { PasskeyAutofillBootstrapError } from '../../errors'
import {
    bootstrapPasskeyAutofill,
    withPasskeyAutofillPaused,
    __resetBootstrapForTests,
} from '../bootstrapPasskeyAutofill'

const subtle = globalThis.crypto.subtle

const IDENTITY_STORE_INTERNAL_ERROR =
    'The operation couldn’t be completed. (ASCredentialIdentityStoreErrorDomain error 0.)'

const intentActions = {
    getPasskeyAction: 'GET_ACTION',
    createPasskeyAction: 'CREATE_ACTION',
}

const makeService = () => ({
    readMasterKey: vi.fn().mockResolvedValue(null),
    setMasterKey: vi.fn().mockResolvedValue(undefined),
    setHdRootKeyId: vi.fn().mockResolvedValue(undefined),
    setMainKeyId: vi.fn().mockResolvedValue(undefined),
    setRegistrationParentKeyId: vi.fn().mockResolvedValue(undefined),
    getHdRootKeyId: vi.fn().mockResolvedValue(null),
    configureIntentActions: vi.fn().mockResolvedValue(undefined),
    isProviderActive: vi.fn().mockResolvedValue(true),
    refreshCredentialIdentities: vi.fn().mockResolvedValue(undefined),
})

/** canary.14 `sealData`: `{iv, content}` with the GCM tag inside `content`. */
const sealMaterial = async (bytes: Uint8Array): Promise<string> => {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    const ciphertext = new Uint8Array(
        await subtle.encrypt(
            { name: 'AES-GCM', iv },
            await subtle.importKey(
                'raw',
                Uint8Array.from(MASTER_KEY),
                { name: 'AES-GCM' },
                false,
                ['encrypt'],
            ),
            new TextEncoder().encode(base64.encode(bytes)),
        ),
    )
    return JSON.stringify({
        iv: base64.encode(iv),
        content: base64.encode(ciphertext),
    })
}

/** Writes a record the way the canary.14 driver does: `k/` meta, `m/` material. */
const seedKeystore = async (
    record: { id: string; type: string } & Record<string, unknown>,
    material?: Uint8Array,
) => {
    mocks.store.set(
        `k/${record.id}`,
        JSON.stringify(record, (_k, value) =>
            value instanceof Uint8Array ? { $u8: base64.encode(value) } : value,
        ),
    )
    if (material) {
        mocks.store.set(`m/${record.id}`, await sealMaterial(material))
    }
}

const ROOT_SEED = new Uint8Array(96).fill(5)

const seedHdRoot = (id = 'root-id') =>
    seedKeystore({ id, type: 'hd-root-key', algorithm: 'raw' }, ROOT_SEED)

/** The dp256 main key, distinguished from the XHD root only by its scheme. */
const seedPasskeyMainKey = (id = 'main-id', parentKeyId?: string) =>
    seedKeystore(
        {
            id,
            type: 'hd-root-key',
            algorithm: 'P256',
            metadata: { storage: 'bytes', scheme: 'pbkdf2-p256', parentKeyId },
        },
        new Uint8Array(64).fill(6),
    )

describe('bootstrapPasskeyAutofill', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        __resetBootstrapForTests()
        mocks.store.clear()
        mocks.readMasterKey.mockResolvedValue(Buffer.from(MASTER_KEY))
        mocks.isMasterKeyReadError.mockReturnValue(false)
        mocks.masterKeyDeferReason.mockReturnValue('undecryptable')
    })

    it('pushes the master key, HD root id, intent actions, then refreshes identities', async () => {
        const service = makeService()
        // Snapshot the bytes at call time: the bootstrap zeroes the Uint8Array
        // in its finally (after the native side has copied it), so the captured
        // reference would otherwise read as zeros by assertion time.
        let receivedMasterKey: Buffer | null = null
        service.setMasterKey.mockImplementation(async (bytes: Uint8Array) => {
            receivedMasterKey = Buffer.from(bytes)
        })
        await seedKeystore({ id: 'k1', type: 'algo25' })
        await seedKeystore(
            { id: 'root-id', type: 'hd-root-key', algorithm: 'raw' },
            Uint8Array.from([1, 2, 3]),
        )

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('ready')

        expect(receivedMasterKey).toEqual(Buffer.from(MASTER_KEY))
        expect(service.setHdRootKeyId).toHaveBeenCalledWith('root-id')
        expect(service.configureIntentActions).toHaveBeenCalledWith(
            'GET_ACTION',
            'CREATE_ACTION',
        )
        expect(service.refreshCredentialIdentities).toHaveBeenCalled()
    })

    it.each([
        ['another key', () => Promise.resolve(new Uint8Array(MASTER_KEY))],
        ['an unreadable one', () => Promise.reject(new Error('locked'))],
    ])('never replaces %s with a key that opens no record', async (_, copy) => {
        const service = makeService()
        service.readMasterKey.mockImplementation(copy)
        await seedHdRoot()
        mocks.readMasterKey.mockResolvedValue(Buffer.alloc(32, 9))

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('failed')

        expect(service.setMasterKey).not.toHaveBeenCalled()
    })

    it('keeps the copy that opens the wallet once a record is sealed under another key', async () => {
        const service = makeService()
        const copy = new Uint8Array(32).fill(9)
        service.readMasterKey.mockResolvedValue(copy)
        await seedHdRoot()
        mocks.store.set('m/old', 'opened by the copy only')
        const openData = mocks.openData.getMockImplementation()!
        mocks.openData.mockImplementation(async (crypto, key, payload) => {
            if (payload !== 'opened by the copy only')
                return openData(crypto, key, payload)
            if (key[0] !== 9) throw new Error('wrong key')
            return ''
        })

        const outcome = await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })
        mocks.openData.mockImplementation(openData)

        expect(outcome).toBe('failed')
        expect(service.setMasterKey).not.toHaveBeenCalled()
        expect(copy).toEqual(new Uint8Array(32))
    })

    it('replaces another key when this one opens a record beside a damaged one', async () => {
        const service = makeService()
        service.readMasterKey.mockResolvedValue(new Uint8Array(32).fill(9))
        mocks.store.set('m/bad', '{"iv":"AA==","content":"AA=="}')
        await seedHdRoot()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setMasterKey).toHaveBeenCalledOnce()
    })

    it('opens no record while the native copy is the same key', async () => {
        const service = makeService()
        const copy = new Uint8Array(MASTER_KEY)
        service.readMasterKey.mockResolvedValue(copy)
        await seedHdRoot()

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('ready')

        expect(mocks.openData).not.toHaveBeenCalled()
        expect(copy).toEqual(new Uint8Array(32))
    })

    it('zeroes the master-key bytes after handing them to the native side', async () => {
        const service = makeService()
        let sharedRef: Uint8Array | null = null
        service.setMasterKey.mockImplementation(async (bytes: Uint8Array) => {
            sharedRef = bytes
        })

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // The Uint8Array handed to the native bridge is wiped once bootstrap
        // unwinds — no non-zeroable secret lingers.
        expect(sharedRef).toEqual(new Uint8Array(32))
    })

    it('skips refreshing identities when the credential provider is inactive', async () => {
        const service = makeService()
        service.isProviderActive.mockResolvedValue(false)

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // The rest of the bootstrap still ran.
        expect(service.setMasterKey).toHaveBeenCalled()
        // But no refresh — nothing to sync to a disabled store, and no error.
        expect(service.refreshCredentialIdentities).not.toHaveBeenCalled()
        expect(mocks.error).not.toHaveBeenCalled()
    })

    it('does not log an error when the identity store is disabled mid-refresh', async () => {
        const service = makeService()
        // Active at check time, but the store reports disabled on the write
        // (the check→enable race).
        service.refreshCredentialIdentities.mockRejectedValue(
            new Error(
                'The operation couldn’t be completed. (ASCredentialIdentityStoreErrorDomain error 1.)',
            ),
        )

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('ready')

        expect(service.refreshCredentialIdentities).toHaveBeenCalled()
        expect(mocks.error).not.toHaveBeenCalled()
        expect(mocks.warn).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ step: 'refreshCredentialIdentities' }),
        )
    })

    it('logs an error and reports failure when refresh fails for a non-store-disabled reason', async () => {
        const service = makeService()
        // App Group misconfiguration shares code 1 but a different domain — a
        // real fault that must still surface.
        service.refreshCredentialIdentities.mockRejectedValue(
            new Error('App Group is not configured for passkey autofill.'),
        )

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('failed')

        expect(mocks.error).toHaveBeenCalledWith(
            expect.any(PasskeyAutofillBootstrapError),
            { step: 'refreshCredentialIdentities' },
        )
    })

    it('skips refreshing identities while the app is in the background', async () => {
        const service = makeService()

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
                isAppInBackground: () => true,
            }),
        ).resolves.toBe('ready')

        expect(service.setMasterKey).toHaveBeenCalled()
        expect(service.configureIntentActions).toHaveBeenCalled()
        expect(service.isProviderActive).not.toHaveBeenCalled()
        expect(service.refreshCredentialIdentities).not.toHaveBeenCalled()
        expect(mocks.error).not.toHaveBeenCalled()
    })

    it('warns instead of reporting when the refresh fails after the app left the foreground', async () => {
        const service = makeService()
        service.refreshCredentialIdentities.mockRejectedValue(
            new Error(IDENTITY_STORE_INTERNAL_ERROR),
        )
        const isAppInBackground = vi
            .fn()
            .mockReturnValueOnce(false)
            .mockReturnValue(true)

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
                isAppInBackground,
            }),
        ).resolves.toBe('ready')

        expect(mocks.error).not.toHaveBeenCalled()
        expect(mocks.warn).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ step: 'refreshCredentialIdentities' }),
        )
    })

    it('still reports an internal identity-store error raised in the foreground', async () => {
        const service = makeService()
        service.refreshCredentialIdentities.mockRejectedValue(
            new Error(IDENTITY_STORE_INTERNAL_ERROR),
        )

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
                isAppInBackground: () => false,
            }),
        ).resolves.toBe('failed')

        const [error, context] = mocks.error.mock.calls[0]
        expect(error).toBeInstanceOf(PasskeyAutofillBootstrapError)
        expect(error.metadata.reportCode).toBe(
            'passkeys.bootstrap.refreshCredentialIdentities',
        )
        expect(error.message).toBe(IDENTITY_STORE_INTERNAL_ERROR)
        expect(context).toEqual({ step: 'refreshCredentialIdentities' })
    })

    it('prefers the dp256 main key over the XHD root', async () => {
        const service = makeService()
        await seedHdRoot()
        await seedPasskeyMainKey()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setMainKeyId).toHaveBeenCalledWith('main-id')
        // Both ids address the same native slot, so pushing the XHD root
        // afterwards would overwrite the main key the providers prefer.
        expect(service.setHdRootKeyId).not.toHaveBeenCalled()
    })

    it('finds the main key regardless of scan order', async () => {
        const service = makeService()
        // Seeded first, so a scan that returns the first `hd-root-key` it sees
        // would hand over the XHD root instead.
        await seedPasskeyMainKey()
        await seedHdRoot()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setMainKeyId).toHaveBeenCalledWith('main-id')
    })

    it('keeps the existing assertion parent and authorizes an account-backed root for registration', async () => {
        const service = makeService()
        await seedHdRoot('unclaimed')
        await seedPasskeyMainKey('existing-main', 'unclaimed/entropy')
        await seedHdRoot('wallet-root')

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
            getPasskeyAnchorSeedIds: () => new Set(['wallet-root']),
        })

        expect(service.setMainKeyId).toHaveBeenCalledWith('existing-main')
        expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
            'wallet-root',
        )
    })

    it('authorizes a main key through the entropy of an account-backed root', async () => {
        const service = makeService()
        await seedHdRoot()
        await seedKeystore({
            id: 'entropy',
            type: 'secret-key',
            metadata: { parentKeyId: 'root-id', entropyKey: true },
        })
        await seedPasskeyMainKey('main-id', 'entropy')

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
            getPasskeyAnchorSeedIds: () => new Set(['root-id']),
        })

        expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
            'main-id',
        )
    })

    describe('when no main key is account-backed', () => {
        const seedOrphanedMainKey = async () => {
            await seedHdRoot('a-orphan')
            await seedKeystore({
                id: 'a-orphan/entropy',
                type: 'secret-key',
                metadata: { parentKeyId: 'a-orphan', entropyKey: true },
            })
            await seedPasskeyMainKey(
                'a-orphan-passkey-main',
                'a-orphan/entropy',
            )
        }

        const seedAnchoredRoot = async (id: string) => {
            await seedHdRoot(id)
            await seedKeystore({
                id: `${id}/entropy`,
                type: 'secret-key',
                metadata: { parentKeyId: id, entropyKey: true },
            })
        }

        const mintInto =
            () => async (seedKeyId: string, entropyChildId: string) => {
                const id = `${seedKeyId}-passkey-main`
                await seedPasskeyMainKey(id, entropyChildId)
                return id
            }

        it('mints one on the lowest anchored root with entropy and authorizes it', async () => {
            const service = makeService()
            await seedOrphanedMainKey()
            await seedAnchoredRoot('wallet-b')
            await seedAnchoredRoot('wallet-a')
            const mintPasskeyMainKey = vi.fn(mintInto())

            await bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
                getPasskeyAnchorSeedIds: () =>
                    new Set(['wallet-a', 'wallet-b']),
                mintPasskeyMainKey,
            })

            expect(mintPasskeyMainKey).toHaveBeenCalledExactlyOnceWith(
                'wallet-a',
                'wallet-a/entropy',
            )
            expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
                'wallet-a-passkey-main',
            )
            expect(service.setMainKeyId).toHaveBeenCalledWith(
                'a-orphan-passkey-main',
            )
            expect(mocks.error).not.toHaveBeenCalled()
        })

        it('warns and falls back to the anchored root when minting cannot read the master key', async () => {
            const service = makeService()
            await seedOrphanedMainKey()
            await seedAnchoredRoot('wallet-a')
            mocks.isMasterKeyReadError.mockReturnValue(true)

            await expect(
                bootstrapPasskeyAutofill({
                    service: service as never,
                    intentActions,
                    getPasskeyAnchorSeedIds: () => new Set(['wallet-a']),
                    mintPasskeyMainKey: vi
                        .fn()
                        .mockRejectedValue(new Error('keychain failed')),
                }),
            ).resolves.toBe('ready')

            expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
                'wallet-a',
            )
            expect(mocks.warn).toHaveBeenCalledWith(expect.any(String), {
                step: 'mintPasskeyMainKey',
            })
            expect(mocks.error).toHaveBeenCalledTimes(1)
            const [reported] = mocks.error.mock.calls[0]
            expect(reported.metadata.reportCode).toBe(
                'passkeys.master_key.undecryptable',
            )
            expect(reported.message).not.toContain('keychain failed')
        })

        it('does not mint when an anchored main key already exists', async () => {
            await seedOrphanedMainKey()
            await seedAnchoredRoot('wallet-a')
            await seedPasskeyMainKey(
                'wallet-a-passkey-main',
                'wallet-a/entropy',
            )
            const mintPasskeyMainKey = vi.fn(mintInto())

            await bootstrapPasskeyAutofill({
                service: makeService() as never,
                intentActions,
                getPasskeyAnchorSeedIds: () => new Set(['wallet-a']),
                mintPasskeyMainKey,
            })

            expect(mintPasskeyMainKey).not.toHaveBeenCalled()
        })

        it('authorizes the anchored root and still finishes when minting fails', async () => {
            const service = makeService()
            await seedOrphanedMainKey()
            await seedAnchoredRoot('wallet-a')
            const failure = new Error('mint failed')

            await expect(
                bootstrapPasskeyAutofill({
                    service: service as never,
                    intentActions,
                    getPasskeyAnchorSeedIds: () => new Set(['wallet-a']),
                    mintPasskeyMainKey: vi.fn().mockRejectedValue(failure),
                }),
            ).resolves.toBe('ready')

            expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
                'wallet-a',
            )
            expect(mocks.error).toHaveBeenCalledWith(failure, {
                step: 'mintPasskeyMainKey',
            })
        })
    })

    it('authorizes the seed of an Algo25-only wallet for registration', async () => {
        const service = makeService()
        await seedKeystore({ id: 'algo25-seed', type: 'seed' }, ROOT_SEED)

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
            getPasskeyAnchorSeedIds: () => new Set(['algo25-seed']),
        })

        expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith(
            'algo25-seed',
        )
    })

    it('revokes registration approval without clearing an existing assertion parent', async () => {
        const service = makeService()
        await seedHdRoot()
        await seedPasskeyMainKey()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
            getPasskeyAnchorSeedIds: () => new Set(),
        })

        expect(service.setMainKeyId).toHaveBeenCalledWith('main-id')
        expect(service.setRegistrationParentKeyId).toHaveBeenCalledWith('')
    })

    it('falls back to the XHD root when no main key exists yet', async () => {
        const service = makeService()
        await seedKeystore({ id: 'root-id', type: 'xhd-root-key' })

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // Deprecated upstream, but it is what a wallet with no main key still
        // derives from, and `selectParentKey` honours a credential's pinned
        // scheme either way.
        expect(service.setHdRootKeyId).toHaveBeenCalledWith('root-id')
        expect(service.setMainKeyId).not.toHaveBeenCalled()
    })

    // A `k/` entry this keystore did not write throws out of the scan. The
    // outer catch keeps the boot alive, but everything after `configureParentKey`
    // is skipped and autofill is silently dead until the entry goes away.
    it('wires the parent and finishes the bootstrap past an undecodable k/ entry', async () => {
        const service = makeService()
        mocks.store.set('k/foreign', 'not json at all')
        await seedPasskeyMainKey()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setMainKeyId).toHaveBeenCalledWith('main-id')
        expect(service.configureIntentActions).toHaveBeenCalled()
        expect(service.refreshCredentialIdentities).toHaveBeenCalled()
    })

    it('never reads root material now that no secret crosses the bridge', async () => {
        const service = makeService()
        await seedHdRoot()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // `openData` is the only path to a decrypted root; the master key is
        // still read (and pushed), but the root's own bytes are not.
        expect(mocks.openData).not.toHaveBeenCalled()
    })

    it('warns and skips HD wiring when the keystore MMKV namespace is empty', async () => {
        const service = makeService()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(mocks.warn).toHaveBeenCalled()
        expect(service.setHdRootKeyId).not.toHaveBeenCalled()
        // The rest of the bootstrap still runs.
        expect(service.setMasterKey).toHaveBeenCalled()
        expect(service.configureIntentActions).toHaveBeenCalled()
        expect(service.refreshCredentialIdentities).toHaveBeenCalled()
    })

    // The `k/` bucket is plaintext metadata, so the root is found by reading
    // it. Only the root's own material is unsealed — the previous
    // implementation decrypted every key in the store to find one.
    it('picks the root out of a populated store without writing anything back', async () => {
        const service = makeService()
        await seedKeystore({ id: 'k1', type: 'algo25' }, new Uint8Array(32))
        await seedKeystore({ id: 'k2', type: 'ed25519' }, new Uint8Array(32))
        await seedHdRoot()

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setHdRootKeyId).toHaveBeenCalledWith('root-id')
        expect(mocks.store.has('k1')).toBe(false)
        expect(mocks.store.has('k2')).toBe(false)
    })

    it('warns and skips HD wiring when no HD root key is present among the stored keys', async () => {
        const service = makeService()
        await seedKeystore({ id: 'k1', type: 'algo25' })
        await seedKeystore({ id: 'k2', type: 'hd-derived-p256' })

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(mocks.warn).toHaveBeenCalled()
        expect(service.setHdRootKeyId).not.toHaveBeenCalled()
    })

    // A failed step must not be followed by further writes: continuing after a
    // rejected `setMasterKey` would push a fresh parent id against whatever
    // master key the native side still holds — the mixed state this bootstrap
    // exists to prevent.
    it('aborts at the first failing native step instead of applying later ones', async () => {
        const service = makeService()
        const rejection = new Error('setMasterKey')
        service.setMasterKey.mockRejectedValue(rejection)
        await seedHdRoot()

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('failed')

        expect(mocks.error).toHaveBeenCalledOnce()
        const [error, context] = mocks.error.mock.calls[0]
        expect(error).toBeInstanceOf(PasskeyAutofillBootstrapError)
        expect(error.step).toBe('setMasterKey')
        expect(error.metadata.reportCode).toBe(
            'passkeys.bootstrap.setMasterKey',
        )
        expect(error.originalError).toBe(rejection)
        expect(context).toEqual({ step: 'setMasterKey' })
        expect(service.setHdRootKeyId).not.toHaveBeenCalled()
        expect(service.configureIntentActions).not.toHaveBeenCalled()
        expect(service.refreshCredentialIdentities).not.toHaveBeenCalled()
    })

    it('aborts on a rejecting setMainKeyId and reports failure', async () => {
        const service = makeService()
        service.setMainKeyId.mockRejectedValue(new Error('setMainKeyId'))
        await seedPasskeyMainKey()

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('failed')

        expect(mocks.error).toHaveBeenCalledWith(expect.any(Error), {
            step: 'setMainKeyId',
        })
        expect(service.configureIntentActions).not.toHaveBeenCalled()
    })

    it('picks the same fallback root regardless of MMKV storage order and warns about the ambiguity', async () => {
        const service = makeService()
        // Seeded in reverse id order: a scan that takes the first record MMKV
        // returns would pick `root-b`.
        await seedHdRoot('root-b')
        await seedHdRoot('root-a')

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setHdRootKeyId).toHaveBeenCalledWith('root-a')
        expect(mocks.warn).toHaveBeenCalledWith(
            expect.stringContaining('Multiple HD roots'),
            expect.objectContaining({
                step: 'configureParentKey',
                hdRootId: 'root-a',
                candidateCount: 2,
            }),
        )
    })

    it('reports duplicate main keys as an error but still wires one deterministically', async () => {
        const service = makeService()
        await seedPasskeyMainKey('main-b')
        await seedPasskeyMainKey('main-a')

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('ready')

        expect(service.setMainKeyId).toHaveBeenCalledWith('main-a')
        expect(mocks.error).toHaveBeenCalledWith(expect.any(Error), {
            step: 'configureParentKey',
        })
    })

    it('invalidates a stale native parent key id when the keystore has no root', async () => {
        const service = makeService()
        service.getHdRootKeyId.mockResolvedValue('gone-root')
        await seedKeystore({ id: 'k1', type: 'algo25' })

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('ready')

        // `''` never resolves to a key, so the providers fail closed instead
        // of deriving from a root the wallet no longer holds.
        expect(service.setHdRootKeyId).toHaveBeenCalledWith('')
    })

    it('does not touch the native parent key id when neither side has a root', async () => {
        const service = makeService()
        await seedKeystore({ id: 'k1', type: 'algo25' })

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        expect(service.setHdRootKeyId).not.toHaveBeenCalled()
        expect(service.setMainKeyId).not.toHaveBeenCalled()
    })

    it('logs through the outer catch when fetching the master key throws', async () => {
        const service = makeService()
        mocks.readMasterKey.mockRejectedValue(new Error('keychain locked'))

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('failed')

        expect(mocks.error).toHaveBeenCalledWith(expect.any(Error), {
            step: 'bootstrapPasskeyAutofill',
        })
        expect(service.setMasterKey).not.toHaveBeenCalled()
    })

    it('reports the unreadable master key by fault name, once per session, without the raw message', async () => {
        const service = makeService()
        mocks.readMasterKey.mockRejectedValue(new Error('keychain failed'))
        mocks.isMasterKeyReadError.mockReturnValue(true)
        const run = () =>
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            })

        await expect(run()).resolves.toBe('failed')
        await expect(run()).resolves.toBe('failed')

        expect(mocks.warn).toHaveBeenCalledWith(expect.any(String), {
            step: 'bootstrapPasskeyAutofill',
        })
        expect(mocks.error).toHaveBeenCalledTimes(1)
        const [reported, context] = mocks.error.mock.calls[0]
        expect(reported.metadata.reportCode).toBe(
            'passkeys.master_key.undecryptable',
        )
        expect(reported.message).not.toContain('keychain failed')
        expect(context).toEqual({ step: 'bootstrapPasskeyAutofill' })
        expect(service.setMasterKey).not.toHaveBeenCalled()
    })

    it('skips quietly when no master key exists yet', async () => {
        const service = makeService()
        mocks.readMasterKey.mockRejectedValue(
            new mocks.MasterKeyNotFoundError(),
        )

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('skipped')

        expect(mocks.error).not.toHaveBeenCalled()
        expect(mocks.warn).toHaveBeenCalled()
        expect(service.setMasterKey).not.toHaveBeenCalled()
    })

    it.each([
        { state: 'in the foreground', isAppInBackground: false, calls: 1 },
        { state: 'while backgrounded', isAppInBackground: true, calls: 0 },
    ])(
        'without a master key, refreshes the identities a wipe may have left $calls times $state',
        async ({ isAppInBackground, calls }) => {
            const service = makeService()
            mocks.readMasterKey.mockRejectedValue(
                new mocks.MasterKeyNotFoundError(),
            )
            service.refreshCredentialIdentities.mockRejectedValue(
                new Error('timed out'),
            )

            await expect(
                bootstrapPasskeyAutofill({
                    service: service as never,
                    intentActions,
                    isAppInBackground: () => isAppInBackground,
                }),
            ).resolves.toBe('skipped')

            expect(service.refreshCredentialIdentities).toHaveBeenCalledTimes(
                calls,
            )
            expect(mocks.error).not.toHaveBeenCalled()
        },
    )

    // The shape Crashlytics actually saw: the error carries the right `name` but
    // fails `instanceof`, because the keystore class it came from is a different
    // module instance than the one this file imported. The mocked class above
    // makes `instanceof` succeed, so only a foreign error reproduces it.
    it('skips quietly when the missing-key error fails instanceof but carries the name', async () => {
        const service = makeService()
        const foreignError = new Error('Master key not found')
        foreignError.name = 'MasterKeyNotFoundError'
        mocks.readMasterKey.mockRejectedValue(foreignError)

        await expect(
            bootstrapPasskeyAutofill({
                service: service as never,
                intentActions,
            }),
        ).resolves.toBe('skipped')

        expect(foreignError instanceof mocks.MasterKeyNotFoundError).toBe(false)
        expect(mocks.error).not.toHaveBeenCalled()
        expect(mocks.warn).toHaveBeenCalled()
        expect(service.setMasterKey).not.toHaveBeenCalled()
    })

    it('wires a root whose sealed material cannot be opened', async () => {
        const service = makeService()
        await seedKeystore({ id: 'root-id', type: 'hd-root-key' })
        mocks.store.set(
            'm/root-id',
            '{"iv":"AAAAAAAAAAAAAAAA","content":"AA=="}',
        )

        await bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // The id is all the providers need; they open the material themselves,
        // so an unreadable `m/` is not this side's problem to detect.
        expect(service.setHdRootKeyId).toHaveBeenCalledWith('root-id')
    })

    it('coalesces overlapping calls into a single in-flight run', async () => {
        const service = makeService()
        let resolveMaster: (key: Buffer) => void = () => undefined
        mocks.readMasterKey.mockReturnValue(
            new Promise<Buffer>(resolve => {
                resolveMaster = resolve
            }),
        )

        const first = bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })
        const second = bootstrapPasskeyAutofill({
            service: service as never,
            intentActions,
        })

        // Both callers share the same promise while the first run is pending.
        expect(second).toBe(first)

        resolveMaster(Buffer.from(MASTER_KEY))
        await first

        expect(mocks.readMasterKey).toHaveBeenCalledOnce()
    })

    it('drains an active native write before wipe and skips refreshes during it', async () => {
        const service = makeService()
        let finishWrite = () => {}
        service.setMasterKey.mockReturnValueOnce(
            new Promise<void>(resolve => {
                finishWrite = resolve
            }),
        )
        const options = { service: service as never, intentActions }
        const writing = bootstrapPasskeyAutofill(options)
        await vi.waitFor(() =>
            expect(service.setMasterKey).toHaveBeenCalledOnce(),
        )

        const clearCredentials = vi.fn(async () => {
            await expect(bootstrapPasskeyAutofill(options)).resolves.toBe(
                'skipped',
            )
        })
        const wipe = withPasskeyAutofillPaused(clearCredentials)

        await expect(bootstrapPasskeyAutofill(options)).resolves.toBe('skipped')
        expect(clearCredentials).not.toHaveBeenCalled()
        finishWrite()
        await writing
        await wipe

        expect(clearCredentials).toHaveBeenCalledOnce()
        await expect(bootstrapPasskeyAutofill(options)).resolves.toBe('ready')
        expect(service.setMasterKey).toHaveBeenCalledTimes(2)
    })

    it('still runs the wipe when the active bootstrap rejects unexpectedly', async () => {
        mocks.readMasterKey.mockRejectedValueOnce(new Error('keychain failed'))
        mocks.error.mockImplementationOnce(() => {
            throw new Error('logger failed')
        })
        const bootstrap = bootstrapPasskeyAutofill({
            service: makeService() as never,
            intentActions,
        })
        const onRejection = expect(bootstrap).rejects.toThrow('logger failed')
        const wipe = vi.fn(async () => {})

        await withPasskeyAutofillPaused(wipe)
        await onRejection

        expect(wipe).toHaveBeenCalledOnce()
    })
})
