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

vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
}))

// The package root loads the native engine, so it is mocked; the primitives
// the snapshot reads come from the real dist.
vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const dist =
        '../../../../node_modules/@algorandfoundation/react-native-keystore/dist'
    const driver = await import(`${dist}/storage/driver.js`)
    const state = await import(`${dist}/storage/state.js`)
    return {
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        decode: state.decode,
        storage: {},
    }
})

import { base64, base64url } from '@scure/base'
import type { KeyData } from '@algorandfoundation/keystore-core'
import {
    METADATA_PREFIX,
    MATERIAL_PREFIX,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import {
    SNAPSHOT_MIN_AGE_MS,
    SNAPSHOT_MIN_LAUNCHES,
    displacedKeyFor,
    resetSnapshotLaunchNotes,
    setMigrationOutcomeSink,
    snapshotLaunchesKeyFor,
} from '@perawallet/wallet-core-shared'
import { fakeStorage } from '../__fixtures__/fakeStorage'
import { sealCanary13Record, sealData } from '../__fixtures__/keystoreFormats'
import { PREFLIGHT_MODULE_ID } from '../preflight'
import {
    deferRevisionToNextLaunch,
    resetDeferredRevisions,
} from '../deferredRevisions'
import { LAYOUT_VERSION_KEY } from '../preflight/0003-remove-layout-version-stamp'
import { MIGRATIONS_LEDGER_KEY } from '../flatCandidate'
import {
    KEYSTORE_SNAPSHOT_KEY,
    clearKeystoreSnapshots,
    ensureKeystoreSnapshot,
    keystoreSnapshotKeys,
    maintainKeystoreSnapshot,
    restoreKeystoreSnapshot,
    takeKeystoreSnapshot,
    type KeystoreSnapshotStores,
} from '../keystoreSnapshot'

const DISPLACED_KEY = displacedKeyFor(KEYSTORE_SNAPSHOT_KEY)
const LAUNCHES_KEY = snapshotLaunchesKeyFor(KEYSTORE_SNAPSHOT_KEY)
const DAY_MS = 86_400_000
const MASTER_KEY = new Uint8Array(32).fill(7)

const ROOT_PRIVATE_KEY = new Uint8Array(32).fill(41)
const LEGACY_PRIVATE_KEY = new Uint8Array(32).fill(42)
const FLAT_PRIVATE_KEY = new Uint8Array(32).fill(43)
const NESTED_PRIVATE_KEY = new Uint8Array(32).fill(44)
const FIXTURE_PRIVATE_KEYS = [
    ROOT_PRIVATE_KEY,
    LEGACY_PRIVATE_KEY,
    FLAT_PRIVATE_KEY,
    NESTED_PRIVATE_KEY,
]

const metadataRecord = (id: string, extra: object = {}): KeyData =>
    ({
        id,
        type: 'ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        publicKey: new Uint8Array(32).fill(9),
        metadata: { name: 'public only' },
        ...extra,
    }) as unknown as KeyData

const withNotes = (
    initial: Record<string, string> = {},
): KeystoreSnapshotStores['notes'] & {
    entries(): Record<string, string>
    trim: ReturnType<typeof vi.fn>
} => ({ ...fakeStorage(initial), trim: vi.fn() })

const seedKeystore = async () => {
    const subtle = globalThis.crypto.subtle
    return fakeStorage({
        [`${MATERIAL_PREFIX}a`]: await sealData(subtle, MASTER_KEY, 'material'),
        [`${METADATA_PREFIX}a`]: serializeKey(metadataRecord('a')),
        // A nested root key: plaintext at rest, so it must stay out of the copy.
        [`${METADATA_PREFIX}nested`]: serializeKey(
            metadataRecord('nested', {
                metadata: {
                    rootKey: {
                        id: 'root',
                        privateKey: NESTED_PRIVATE_KEY,
                    },
                },
            }),
        ),
        // The pre-unification base64url payload, carrying a private key.
        [`${METADATA_PREFIX}legacy`]: base64url.encode(
            new TextEncoder().encode(
                JSON.stringify({
                    id: 'legacy',
                    privateKey: Array.from(LEGACY_PRIVATE_KEY),
                }),
            ),
        ),
        [`${METADATA_PREFIX}undecodable`]: '{not a record',
        'flat-sealed': await sealCanary13Record(subtle, MASTER_KEY, {
            id: 'flat-sealed',
            privateKey: Array.from(FLAT_PRIVATE_KEY),
        }),
        // `openFlatProviderRecord` accepts an unsealed base64url record.
        'flat-plain': base64url.encode(
            new TextEncoder().encode(
                JSON.stringify({
                    id: 'flat-plain',
                    privateKey: Array.from(ROOT_PRIVATE_KEY),
                }),
            ),
        ),
        [MIGRATIONS_LEDGER_KEY]: '{"module":{"id":1}}',
        [LAYOUT_VERSION_KEY]: '1',
    })
}

describe('keystore snapshot', () => {
    const sink = vi.fn()

    beforeEach(() => {
        setMigrationOutcomeSink(sink)
        sink.mockClear()
        resetSnapshotLaunchNotes()
        resetDeferredRevisions()
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    describe('keystoreSnapshotKeys', () => {
        it('lists m/ values, sealed flat records and secret-free k/ records only', async () => {
            const keystore = await seedKeystore()

            expect(keystoreSnapshotKeys(keystore).sort()).toEqual(
                [
                    `${MATERIAL_PREFIX}a`,
                    `${METADATA_PREFIX}a`,
                    'flat-sealed',
                ].sort(),
            )
        })
    })

    describe('takeKeystoreSnapshot', () => {
        it('copies the stored bytes verbatim and no entry holds a fixture private key', async () => {
            const keystore = await seedKeystore()
            const notes = withNotes()

            const result = takeKeystoreSnapshot({ keystore, notes })

            expect(result).toBe('taken')
            const { entries } = JSON.parse(
                notes.entries()[KEYSTORE_SNAPSHOT_KEY],
            )
            expect(Object.keys(entries).sort()).toEqual(
                [
                    `${MATERIAL_PREFIX}a`,
                    `${METADATA_PREFIX}a`,
                    'flat-sealed',
                ].sort(),
            )
            for (const [key, value] of Object.entries(entries)) {
                expect(value).toBe(keystore.getString(key))
                for (const secret of FIXTURE_PRIVATE_KEYS) {
                    expect(value).not.toContain(base64.encode(secret))
                    expect(value).not.toContain(Array.from(secret).join(','))
                }
            }
        })

        it('writes only to the note store and leaves the keystore untouched', async () => {
            const keystore = await seedKeystore()
            const before = keystore.entries()

            takeKeystoreSnapshot({ keystore, notes: withNotes() })

            expect(keystore.entries()).toEqual(before)
        })

        it('reports the keystore subject with the entry count', async () => {
            const keystore = await seedKeystore()

            takeKeystoreSnapshot({ keystore, notes: withNotes() })

            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'keystore',
                migrationId: 'keystore-snapshot',
                operation: 'snapshot',
                outcome: 'applied',
                counts: { changed: 3 },
            })
        })

        it('writes nothing for an empty keystore', () => {
            const notes = withNotes()

            const result = takeKeystoreSnapshot({
                keystore: fakeStorage(),
                notes,
            })

            expect(result).toBe('empty')
            expect(notes.getAllKeys()).toEqual([])
        })
    })

    describe('ensureKeystoreSnapshot', () => {
        it('is true when the copy is held', async () => {
            const keystore = await seedKeystore()

            expect(
                ensureKeystoreSnapshot({ keystore, notes: withNotes() }),
            ).toBe(true)
        })

        it('is false when the note store cannot be written', async () => {
            const keystore = await seedKeystore()
            const notes = withNotes()
            notes.set = () => {
                throw new Error('disk full')
            }

            expect(ensureKeystoreSnapshot({ keystore, notes })).toBe(false)
        })
    })

    describe('restoreKeystoreSnapshot', () => {
        it('puts the pre-migration bytes back and keeps records added since', async () => {
            const keystore = await seedKeystore()
            const notes = withNotes()
            const original = keystore.entries()
            takeKeystoreSnapshot({ keystore, notes })
            keystore.set(`${MATERIAL_PREFIX}a`, 'rewritten')
            keystore.remove(`${METADATA_PREFIX}a`)
            keystore.set(`${METADATA_PREFIX}new`, 'added later')

            const result = restoreKeystoreSnapshot({ keystore, notes })

            expect(result).toEqual({ status: 'read', value: 3 })
            expect(keystore.getString(`${MATERIAL_PREFIX}a`)).toBe(
                original[`${MATERIAL_PREFIX}a`],
            )
            expect(keystore.getString(`${METADATA_PREFIX}a`)).toBe(
                original[`${METADATA_PREFIX}a`],
            )
            expect(keystore.getString(`${METADATA_PREFIX}new`)).toBe(
                'added later',
            )
        })
    })

    describe('restoring over a record that now carries a plaintext key', () => {
        it('writes nothing and keeps the key out of the note store', async () => {
            const keystore = await seedKeystore()
            const notes = withNotes()
            takeKeystoreSnapshot({ keystore, notes })
            const worse = serializeKey(
                metadataRecord('a', {
                    metadata: {
                        rootKey: { id: 'root', privateKey: NESTED_PRIVATE_KEY },
                    },
                }),
            )
            keystore.set(`${METADATA_PREFIX}a`, worse)
            keystore.set(`${MATERIAL_PREFIX}a`, 'rewritten')
            sink.mockClear()

            const result = restoreKeystoreSnapshot({ keystore, notes })

            expect(result).toEqual({ status: 'failed', reason: 'unknown' })
            expect(keystore.getString(`${METADATA_PREFIX}a`)).toBe(worse)
            expect(keystore.getString(`${MATERIAL_PREFIX}a`)).toBe('rewritten')
            expect(notes.getString(DISPLACED_KEY)).toBeUndefined()
            expect(sink).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    operation: 'restore',
                    outcome: 'deferred',
                    reason: 'unknown',
                }),
            )
        })
    })

    describe('decoded records', () => {
        it('zeroes the key bytes the filter decodes from a record it rejects', async () => {
            const keystore = await seedKeystore()
            const typedArray = Object.getPrototypeOf(Uint8Array.prototype) as {
                fill: (value: number) => unknown
            }
            const fill = vi.spyOn(typedArray, 'fill')

            keystoreSnapshotKeys(keystore)

            const wiped = fill.mock.contexts.filter(
                (context): context is Uint8Array =>
                    context instanceof Uint8Array &&
                    context.length === NESTED_PRIVATE_KEY.length,
            )
            expect(wiped.length).toBeGreaterThanOrEqual(2)
            for (const bytes of wiped) {
                expect(bytes.every(byte => byte === 0)).toBe(true)
            }
            fill.mockRestore()
        })
    })

    describe('clearKeystoreSnapshots', () => {
        it('removes the snapshot, displaced and launch keys and compacts the store', () => {
            const notes = withNotes({
                [KEYSTORE_SNAPSHOT_KEY]: '{}',
                [DISPLACED_KEY]: '{}',
                [LAUNCHES_KEY]: '2',
                other: 'kept',
            })

            clearKeystoreSnapshots({ notes })

            expect(notes.getAllKeys()).toEqual(['other'])
            expect(notes.trim).toHaveBeenCalledOnce()
        })
    })

    describe('maintainKeystoreSnapshot', () => {
        const seedDue = (launches = SNAPSHOT_MIN_LAUNCHES - 1) =>
            withNotes({
                [KEYSTORE_SNAPSHOT_KEY]: JSON.stringify({
                    takenAt: Date.now() - SNAPSHOT_MIN_AGE_MS - DAY_MS,
                    entries: { [`${MATERIAL_PREFIX}a`]: '{}' },
                }),
                [LAUNCHES_KEY]: String(launches),
            })

        it('counts the launch and releases once due and healthy', () => {
            const notes = seedDue()

            maintainKeystoreSnapshot({ isHealthy: true }, { notes })

            expect(notes.getAllKeys()).toEqual([])
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'keystore',
                migrationId: 'keystore-snapshot',
                operation: 'release',
                outcome: 'applied',
            })
        })

        it('keeps the snapshot when the launch is unhealthy', () => {
            const notes = seedDue()

            maintainKeystoreSnapshot({ isHealthy: false }, { notes })

            expect(notes.getString(KEYSTORE_SNAPSHOT_KEY)).toBeDefined()
            expect(notes.getString(LAUNCHES_KEY)).toBe(
                String(SNAPSHOT_MIN_LAUNCHES),
            )
        })

        it('keeps the snapshot while a keystore module has a deferred revision', () => {
            const notes = seedDue()
            deferRevisionToNextLaunch(PREFLIGHT_MODULE_ID, 1)

            maintainKeystoreSnapshot({ isHealthy: true }, { notes })

            expect(notes.getString(KEYSTORE_SNAPSHOT_KEY)).toBeDefined()
        })

        it('keeps a due snapshot in the launch a later revision ran under it', async () => {
            const notes = seedDue()
            const keystore = await seedKeystore()

            expect(ensureKeystoreSnapshot({ keystore, notes })).toBe(true)
            maintainKeystoreSnapshot({ isHealthy: true }, { notes })

            expect(notes.getString(KEYSTORE_SNAPSHOT_KEY)).toBeDefined()
        })

        it('keeps the snapshot before enough launches have passed', () => {
            const notes = seedDue(0)

            maintainKeystoreSnapshot({ isHealthy: true }, { notes })

            expect(notes.getString(KEYSTORE_SNAPSHOT_KEY)).toBeDefined()
        })

        it('never throws', () => {
            const notes = withNotes()
            notes.getString = () => {
                throw new Error('locked')
            }

            expect(() =>
                maintainKeystoreSnapshot({ isHealthy: true }, { notes }),
            ).not.toThrow()
        })
    })
})
