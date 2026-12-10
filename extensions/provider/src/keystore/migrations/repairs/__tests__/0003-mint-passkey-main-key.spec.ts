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

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@perawallet/wallet-core-shared'
import { base64 } from '@scure/base'
import {
    createSecretScratch,
    validateMigrations,
    type MigrationUtils,
} from '@algorandfoundation/provider-migrations'
import { assertIdempotent } from '@algorandfoundation/provider-migrations/testing'

// See 0002-lift-nested-material.spec.ts (preflight) for why the package root
// is mocked and why the prefixes/`serializeKey`/`MasterKeyNotFoundError`
// still come from its real dist while `sealData`/`openData`/`decode` cannot.
vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const driver =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js')
    const errors =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/errors.js')
    const formats = await import('../../__fixtures__/keystoreFormats')

    return {
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: formats.sealData,
        openData: vi.fn(formats.openData),
        decode: formats.decode,
    }
})

vi.mock('../../deferredRevisions', () => ({
    deferRevisionToNextLaunch: vi.fn(),
}))

import {
    MasterKeyNotFoundError,
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    openData,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import type { PeraMigrationContext } from '../../types'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../../__fixtures__/fakeStorage'
import {
    decode,
    openData as realOpenData,
    sealData,
} from '../../__fixtures__/keystoreFormats'
import { createDeclinedRegister } from '../../declined'
import { deferRevisionToNextLaunch } from '../../deferredRevisions'
import { passkeyMainKeyId } from '../../../passkeyMainKey'
import { migration } from '../0003-mint-passkey-main-key'
import { REPAIRS_MODULE_ID, repairsMigrations } from '../index'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle

/** 16 bytes of 0x0a — the entropy every fixture wallet is built from. */
const ENTROPY = new Uint8Array(16).fill(10)

/**
 * PBKDF2-HMAC-SHA512(ENTROPY, salt `"liquid"`, 210,000 iterations, 64 bytes) —
 * the same contract `generateDP256Main` derives under. Pinned as a literal
 * rather than recomputed so a drift in salt, iteration count, digest or length
 * fails here instead of agreeing with itself.
 */
const MAIN_KEY_VECTOR =
    '9ca81987e424d8ca5bf7b572069af03d9f01b20f9e1d00d26f2008d518d8e5c5' +
    'b7df9a4c06c9fc7fbd858b8d40d4c728a57db216f250f4084d062de3298a3018'

const toHex = (bytes: Uint8Array): string =>
    Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

let logWarn: ReturnType<typeof vi.fn>

const utils = (): MigrationUtils => ({
    revision: {
        module: REPAIRS_MODULE_ID,
        id: migration.id,
        name: migration.name,
    },
    secrets: createSecretScratch().scratch,
    log: { info: vi.fn(), warn: logWarn, error: vi.fn() },
})

let noteStore: Record<string, string>

const noteStoreApi = () => ({
    getString: (key: string) => noteStore[key],
    set: (key: string, value: string) => {
        noteStore[key] = value
    },
})

let masterKeyForRead: ReturnType<typeof vi.fn>

const context = (storage: FakeKeychainStorage): PeraMigrationContext => ({
    storage,
    subtle,
    masterKeyForRead: masterKeyForRead as () => Promise<Uint8Array>,
    declined: createDeclinedRegister(noteStoreApi()),
    getPasskeyAnchorSeedIds: async () => new Set(['hd-1', 'hd-a', 'hd-b']),
})

/** The XHD wallet root as `useHDWallet` persists it. */
const seedRoot = (storage: FakeKeychainStorage, id: string): void => {
    storage.set(
        METADATA_PREFIX + id,
        serializeKey({
            id,
            type: 'hd-root-key',
            algorithm: 'raw',
            extractable: true,
            keyUsages: ['deriveKey', 'deriveBits'],
            metadata: { storage: 'bytes', scheme: 'bip39' },
            version: 1,
        }),
    )
    storage.set(MATERIAL_PREFIX + id, 'sealed-root-material')
}

/** The `secret-key` child `commitSecret` writes for a seed's BIP39 entropy. */
const entropyChild = async (
    storage: FakeKeychainStorage,
    params: { id: string; parentKeyId: string; entropy?: Uint8Array },
): Promise<void> => {
    storage.set(
        METADATA_PREFIX + params.id,
        serializeKey({
            id: params.id,
            type: 'secret-key',
            algorithm: 'raw',
            extractable: false,
            keyUsages: [],
            metadata: {
                storage: 'bytes',
                parentKeyId: params.parentKeyId,
                entropyKey: true,
            },
            version: 1,
        }),
    )
    storage.set(
        MATERIAL_PREFIX + params.id,
        await sealData(
            subtle,
            MASTER_KEY,
            base64.encode(params.entropy ?? ENTROPY),
        ),
    )
}

/** A wallet that already carries its dp256 main key. */
const existingMainKey = (
    storage: FakeKeychainStorage,
    params: { id: string; parentKeyId: string },
): void => {
    storage.set(
        METADATA_PREFIX + params.id,
        serializeKey({
            id: params.id,
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            keyUsages: ['deriveBits', 'deriveKey'],
            metadata: {
                storage: 'bytes',
                scheme: 'pbkdf2-p256',
                parentKeyId: params.parentKeyId,
                id: params.id,
            },
            version: 1,
        }),
    )
    storage.set(MATERIAL_PREFIX + params.id, 'sealed-main-key-material')
}

/**
 * A child of the same root that the mint must not derive from. Every clause of
 * the discriminator gets one that defeats exactly that clause. `parentKeyId`
 * itself is no discriminator: `useAlgo25.ts:92` and `useQuantum.ts:89` write it
 * on ordinary derived children.
 */
const derivedChild = (
    storage: FakeKeychainStorage,
    params: {
        id: string
        parentKeyId: string
        type: string
        entropyKey?: boolean
    },
): void => {
    storage.set(
        METADATA_PREFIX + params.id,
        serializeKey({
            id: params.id,
            type: params.type,
            algorithm: 'raw',
            extractable: false,
            keyUsages: [],
            metadata: {
                storage: 'bytes',
                parentKeyId: params.parentKeyId,
                ...(params.entropyKey ? { entropyKey: true } : {}),
            },
            version: 1,
        }),
    )
    storage.set(MATERIAL_PREFIX + params.id, 'sealed-derived-material')
}

const bip39Wallet = async (
    storage: FakeKeychainStorage,
    rootId = 'hd-1',
    childId = 'ent-1',
): Promise<void> => {
    seedRoot(storage, rootId)
    await entropyChild(storage, { id: childId, parentKeyId: rootId })
}

const declinedIds = (): string[] =>
    createDeclinedRegister(noteStoreApi()).read(REPAIRS_MODULE_ID)

describe('0003-mint-passkey-main-key', () => {
    beforeEach(() => {
        masterKeyForRead = vi.fn(async () => MASTER_KEY.slice())
        noteStore = {}
        logWarn = vi.fn()
        vi.spyOn(logger, 'debug').mockImplementation(() => {})
        vi.mocked(openData).mockReset()
        vi.mocked(openData).mockImplementation(realOpenData)
        vi.mocked(deferRevisionToNextLaunch).mockClear()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('mints a main key only from a root with an account reference', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage, 'hd-a', 'ent-a')
        await bip39Wallet(storage, 'hd-b', 'ent-b')
        const migrationContext = context(storage)
        migrationContext.getPasskeyAnchorSeedIds = async () => new Set(['hd-b'])

        await migration.up(migrationContext, utils())

        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-a')),
        ).toBeUndefined()
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-b')),
        ).toBeDefined()
    })

    it('defers to the next launch, untouched, when no account seed resolver is registered', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const migrationContext = context(storage)
        migrationContext.getPasskeyAnchorSeedIds = undefined

        await migration.up(migrationContext, utils())

        expect(masterKeyForRead).not.toHaveBeenCalled()
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(deferRevisionToNextLaunch).toHaveBeenCalledWith(
            REPAIRS_MODULE_ID,
            migration.id,
        )
        expect(declinedIds()).toEqual([])
    })

    it('defers to the next launch when the account seed references cannot be read', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const migrationContext = context(storage)
        migrationContext.getPasskeyAnchorSeedIds = async () => {
            throw new Error('Accounts store did not hydrate')
        }

        await migration.up(migrationContext, utils())

        expect(masterKeyForRead).not.toHaveBeenCalled()
        expect(deferRevisionToNextLaunch).toHaveBeenCalledWith(
            REPAIRS_MODULE_ID,
            migration.id,
        )
        expect(declinedIds()).toEqual([])
    })

    it('declines every root, without deferring, when no account uses one', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const migrationContext = context(storage)
        migrationContext.getPasskeyAnchorSeedIds = async () => new Set()

        await migration.up(migrationContext, utils())

        expect(masterKeyForRead).not.toHaveBeenCalled()
        expect(deferRevisionToNextLaunch).not.toHaveBeenCalled()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('does not defer a store with no wallet root, even without a resolver', async () => {
        const migrationContext = context(fakeStorage({}))
        migrationContext.getPasskeyAnchorSeedIds = undefined

        await migration.up(migrationContext, utils())

        expect(deferRevisionToNextLaunch).not.toHaveBeenCalled()
    })

    it('mints a pbkdf2-p256 root from the entropy child', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)

        await migration.up(context(storage), utils())

        const mainKeyId = passkeyMainKeyId('hd-1')
        expect(decode(storage.getString(METADATA_PREFIX + mainKeyId)!)).toEqual(
            {
                id: mainKeyId,
                type: 'hd-root-key',
                // Both halves of `deriveDomainKey`'s parent guard (create.js:774).
                algorithm: 'P256',
                extractable: false,
                keyUsages: ['deriveBits', 'deriveKey'],
                metadata: {
                    storage: 'bytes',
                    scheme: 'pbkdf2-p256',
                    // The entropy child, not the XHD root.
                    parentKeyId: 'ent-1',
                    id: mainKeyId,
                },
                version: 1,
            },
        )
    })

    it('seals main-key material that opens to the PBKDF2 reference vector', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)

        await migration.up(context(storage), utils())

        const sealed = storage.getString(
            MATERIAL_PREFIX + passkeyMainKeyId('hd-1'),
        )!
        const bytes = base64.decode(
            await realOpenData(subtle, MASTER_KEY, sealed),
        )
        expect(bytes).toHaveLength(64)
        expect(toHex(bytes)).toBe(MAIN_KEY_VECTOR)
    })

    it('leaves a wallet that already has a main key untouched, without reading the master key', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        existingMainKey(storage, { id: 'main-existing', parentKeyId: 'ent-1' })
        const before = storage.entries()

        await migration.up(context(storage), utils())

        expect(storage.entries()).toEqual(before)
        // A second main key would change which secret new credentials derive
        // from; reading the master key here would also be an unexplained
        // biometric prompt at launch.
        expect(masterKeyForRead).not.toHaveBeenCalled()
    })

    it('is a no-op on empty storage', async () => {
        const storage = fakeStorage({})

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()
        expect(storage.entries()).toEqual({})
        expect(masterKeyForRead).not.toHaveBeenCalled()
        // A device with no wallet has declined nothing. `declined.record`
        // drops an empty id list (`declined.ts:123`), so the warning is the
        // only observable difference if the early return goes.
        expect(noteStore).toEqual({})
        expect(logger.debug).not.toHaveBeenCalled()
    })

    // Two entropy children of one root is not a shape any writer produces, but
    // if it ever occurs the chosen secret must not come down to `getAllKeys()`
    // order — the wrong one mints a main key no mnemonic reproduces.
    it('picks the same entropy child whichever order the scan returns', async () => {
        const mint = async (first: string, second: string) => {
            const storage = fakeStorage({})
            seedRoot(storage, 'hd-1')
            await entropyChild(storage, { id: first, parentKeyId: 'hd-1' })
            await entropyChild(storage, {
                id: second,
                parentKeyId: 'hd-1',
                entropy: new Uint8Array(16).fill(11),
            })

            await migration.up(context(storage), utils())

            return (
                decode(
                    storage.getString(
                        METADATA_PREFIX + passkeyMainKeyId('hd-1'),
                    )!,
                ) as { metadata: { parentKeyId: string } }
            ).metadata.parentKeyId
        }

        expect(await mint('ent-a', 'ent-b')).toBe('ent-a')
        expect(await mint('ent-b', 'ent-a')).toBe('ent-a')
    })

    it('mints exactly one main key when the device has two bip39 wallets', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage, 'hd-b', 'ent-b')
        await bip39Wallet(storage, 'hd-a', 'ent-a')

        await migration.up(context(storage), utils())

        const minted = storage
            .getAllKeys()
            .filter(key => key.startsWith(METADATA_PREFIX))
            .filter(key => {
                const record = decode(storage.getString(key)!) as {
                    metadata?: { scheme?: string }
                }
                return record.metadata?.scheme === 'pbkdf2-p256'
            })
        // Sorted, so the winner does not depend on `getAllKeys()` order.
        expect(minted).toEqual([METADATA_PREFIX + passkeyMainKeyId('hd-a')])
    })

    // A wrong parent here is silent and unrecoverable: the record still looks
    // like a valid main key, but every passkey the device ever derives comes
    // from a secret the mnemonic does not reproduce.
    it('derives from the entropy child, not an unflagged secret-key sibling', async () => {
        const storage = fakeStorage({})
        seedRoot(storage, 'hd-1')
        // Sorts ahead of the entropy child, so a weakened predicate wins
        // outright rather than tying.
        derivedChild(storage, {
            id: 'a-secret',
            parentKeyId: 'hd-1',
            type: 'secret-key',
        })
        await entropyChild(storage, { id: 'ent-1', parentKeyId: 'hd-1' })

        await migration.up(context(storage), utils())

        const mainKeyId = passkeyMainKeyId('hd-1')
        const record = decode(
            storage.getString(METADATA_PREFIX + mainKeyId)!,
        ) as { metadata: { parentKeyId: string } }
        expect(record.metadata.parentKeyId).toBe('ent-1')
        const bytes = base64.decode(
            await realOpenData(
                subtle,
                MASTER_KEY,
                storage.getString(MATERIAL_PREFIX + mainKeyId)!,
            ),
        )
        expect(toHex(bytes)).toBe(MAIN_KEY_VECTOR)
    })

    // Defence in depth: no writer produces this record, but `entropyKey` alone
    // would let one do so, and the failure is the silent one above.
    it('ignores an entropyKey flag on a record that is not a secret-key', async () => {
        const storage = fakeStorage({})
        seedRoot(storage, 'hd-1')
        derivedChild(storage, {
            id: 'algo25-child',
            parentKeyId: 'hd-1',
            type: 'ed25519',
            entropyKey: true,
        })
        await entropyChild(storage, { id: 'ent-1', parentKeyId: 'hd-1' })

        await migration.up(context(storage), utils())

        const record = decode(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1'))!,
        ) as { metadata: { parentKeyId: string } }
        expect(record.metadata.parentKeyId).toBe('ent-1')
    })

    it('mints past a k/ entry whose read throws', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        storage.set(METADATA_PREFIX + 'unreadable', '{}')
        const realGet = storage.getString.bind(storage)
        storage.getString = (key: string) => {
            if (key === METADATA_PREFIX + 'unreadable') {
                throw new Error('scan read boom')
            }
            return realGet(key)
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        // Reached the mint: one bad neighbour in the scan must not cost the
        // wallet its main key, nor fail the module.
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeDefined()
    })

    it('mints past a k/ entry this keystore did not write', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        storage.set(METADATA_PREFIX + 'foreign', 'not json at all')

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeDefined()
    })

    it('resolves and declines when a wallet root has no entropy child', async () => {
        const storage = fakeStorage({})
        seedRoot(storage, 'hd-1')
        const before = storage.entries()

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        expect(storage.entries()).toEqual(before)
        expect(declinedIds()).toEqual(['hd-1'])
        // Decided from `k/` alone — no material read, so no biometric prompt.
        expect(masterKeyForRead).not.toHaveBeenCalled()
    })

    it('resolves and declines when the entropy child cannot be opened', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        vi.mocked(openData).mockRejectedValueOnce(new Error('bad seal'))

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        // Nothing half-written: neither half of the main key survives.
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(
            storage.getString(MATERIAL_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('resolves and declines when the entropy child has no sealed material', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        storage.remove(MATERIAL_PREFIX + 'ent-1')
        const consoleWarn = vi.mocked(logger.debug)

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        // The named branch, not the generic catch: without it `openData` is
        // handed `undefined` and the outcome is identical but the diagnostic
        // is a decoding error rather than "the material is missing".
        expect(consoleWarn).toHaveBeenCalledWith(
            expect.stringContaining('has no sealed material'),
        )
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('rolls the sealed material back when the metadata write fails', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const mainKeyId = passkeyMainKeyId('hd-1')
        const realSet = storage.set.bind(storage)
        storage.set = (key: string, value: string) => {
            if (key === METADATA_PREFIX + mainKeyId) {
                throw new Error('metadata write boom')
            }
            realSet(key, value)
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        // A `k/`-less `m/` is invisible, but a surviving one would be adopted
        // by a later run as an authoritative half-written root.
        expect(storage.getString(MATERIAL_PREFIX + mainKeyId)).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('writes no metadata when the material seal fails', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const mainKeyId = passkeyMainKeyId('hd-1')
        const realSet = storage.set.bind(storage)
        storage.set = (key: string, value: string) => {
            if (key === MATERIAL_PREFIX + mainKeyId) {
                throw new Error('material write boom')
            }
            realSet(key, value)
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        // Material first, metadata second: a `k/` root whose `m/` cannot be
        // opened is one `selectParentKey` commits to and then fails on, which
        // is worse than no root at all.
        expect(storage.getString(METADATA_PREFIX + mainKeyId)).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('resolves when the rollback itself fails', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const mainKeyId = passkeyMainKeyId('hd-1')
        const realSet = storage.set.bind(storage)
        storage.set = (key: string, value: string) => {
            if (key === METADATA_PREFIX + mainKeyId) {
                throw new Error('metadata write boom')
            }
            realSet(key, value)
        }
        storage.remove = () => {
            throw new Error('remove boom')
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('resolves when the initial key scan throws', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        storage.getAllKeys = () => {
            throw new Error('mmkv boom')
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()
        expect(masterKeyForRead).not.toHaveBeenCalled()
    })

    it('resolves when reading the entropy child material throws', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        const realGet = storage.getString.bind(storage)
        storage.getString = (key: string) => {
            if (key === MATERIAL_PREFIX + 'ent-1') throw new Error('read boom')
            return realGet(key)
        }

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('resolves and declines on a fresh install with no master key', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        masterKeyForRead = vi.fn(async () => {
            throw new MasterKeyNotFoundError()
        })

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    // A cancelled or unavailable Keychain (`errSecUserCanceled`,
    // `errSecInteractionNotAllowed`, Android `KeyPermanentlyInvalidatedException`)
    // arrives as a plain `Error`, not `MasterKeyNotFoundError`. Rethrowing it
    // would reject `up` and, with the ledger unwritten, re-fail on every launch.
    // Safe here only because this module runs after upstream's adoption and
    // nothing destructive follows a decline. The preflight revisions rethrow
    // instead: a ledgered decline there hands the record to upstream.
    it('resolves and declines when the Keychain read fails for any other reason', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)
        masterKeyForRead = vi.fn(async () => {
            throw new Error('-128: User canceled the operation.')
        })

        await expect(
            migration.up(context(storage), utils()),
        ).resolves.toBeUndefined()

        expect(masterKeyForRead).toHaveBeenCalled()
        expect(
            storage.getString(METADATA_PREFIX + passkeyMainKeyId('hd-1')),
        ).toBeUndefined()
        expect(declinedIds()).toEqual(['hd-1'])
    })

    it('is idempotent', async () => {
        const storage = fakeStorage({})
        await bip39Wallet(storage)

        await assertIdempotent({
            migration,
            context: () => context(storage),
            snapshot: ({ storage: store }) =>
                (store as FakeKeychainStorage).entries(),
        })
    })

    it('has a valid manifest', () => {
        expect(() =>
            validateMigrations(repairsMigrations, REPAIRS_MODULE_ID),
        ).not.toThrow()
    })

    // `validateMigrations` above only rejects a descending id; this pins the
    // concrete registration, which is what decides run order.
    it('is registered after the credential rematerialization revision', () => {
        expect(repairsMigrations.map(revision => revision.name)).toEqual([
            'normalize-canary13-records',
            'rematerialize-passkey-credentials',
            'mint-passkey-main-key',
            'stamp-quantum-derivation',
            'url-safe-passkey-user-id',
            'readopt-stranded-hd-records',
            'relink-hd-entropy-by-derivation',
            'rerun-early-repairs',
            'readopt-stranded-records',
        ])
    })
})
