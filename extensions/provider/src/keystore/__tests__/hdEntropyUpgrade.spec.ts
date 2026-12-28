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

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) =>
        globalThis.crypto.getRandomValues(new Uint8Array(size)),
}))

const readMasterKey = vi.hoisted(() => vi.fn())

vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const dist =
        '../../../node_modules/@algorandfoundation/react-native-keystore/dist'
    const driver = await import(`${dist}/storage/driver.js`)
    const errors = await import(`${dist}/errors.js`)
    const crypto = await import(`${dist}/storage/crypto.js`)
    const state = await import(`${dist}/storage/state.js`)

    return {
        ...(await import('../migrations/__fixtures__/storageFiles'))
            .storageFiles,
        nameInGeneration: (name: string) => name,
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: crypto.sealData,
        openData: crypto.openData,
        decode: state.decode,
        readMasterKey,
        storage: {},
    }
})

import {
    WithMigrations,
    memoryLedger,
    type MigrationLedger,
    type MigrationsApi,
} from '@algorandfoundation/provider-migrations'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    MasterKeyNotFoundError,
    decode,
} from '@algorandfoundation/react-native-keystore'
import { migrations as upstreamMigrations } from '../../../node_modules/@algorandfoundation/react-native-keystore/dist/migrations/index.js'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../migrations/__fixtures__/fakeStorage'
import {
    canary13DerivedChild,
    sealCanary13Record,
} from '../migrations/__fixtures__/keystoreFormats'
import {
    resetDeferredRevisions,
    withDeferredRevisions,
} from '../migrations/deferredRevisions'
import {
    PREFLIGHT_MODULE_ID,
    preflightMigrations,
} from '../migrations/preflight'
import { REPAIRS_MODULE_ID } from '../migrations/repairs'
import { UPSTREAM_KEYSTORE_MODULE_ID } from '../keystoreMigrationModules'
import { WithPeraKeystorePreflight } from '../withPeraKeystorePreflight'
import { WithPeraKeystoreRepairs } from '../withPeraKeystoreRepairs'

const MASTER_KEY = new Uint8Array(32).fill(7)
const WALLET_ID = 'b3c1a7e2-pera6-wallet'
const ENTROPY_ID = '0192f1c4-entropy'
const ROOT_MATERIAL = Uint8Array.from({ length: 96 }, (_, i) => i + 1)

/** What 7.0.x (keystore canary.13) wrote for a migrated Pera 6 HD wallet. */
const SEVEN_ZERO_HD_WALLET: Record<string, unknown>[] = [
    {
        id: WALLET_ID,
        type: 'seed',
        algorithm: 'raw',
        format: 'raw',
        extractable: true,
        keyUsages: ['deriveKey', 'deriveBits'],
        privateKey: ROOT_MATERIAL,
        metadata: { scheme: 'bip39', pera: { createdAt: '2026-03-01' } },
    },
    {
        id: ENTROPY_ID,
        type: 'secret-key',
        name: 'Secret',
        algorithm: 'raw',
        format: 'raw',
        extractable: true,
        keyUsages: [],
        privateKey: new Uint8Array(16).fill(4),
        metadata: { parentKeyId: WALLET_ID, entropyKey: true },
    },
    canary13DerivedChild({
        id: 'child-0',
        parentKeyId: WALLET_ID,
        rootPrivateKey: ROOT_MATERIAL,
    }) as unknown as Record<string, unknown>,
    {
        id: 'pera.pinCode',
        type: 'secret-key',
        name: 'Secret',
        algorithm: 'raw',
        format: 'raw',
        extractable: true,
        keyUsages: [],
        privateKey: new Uint8Array(16).fill(8),
        metadata: {},
    },
]

type LaunchOptions = {
    /** Master-key read for upstream's adoption only; preflight keeps `readMasterKey`. */
    upstreamRead?: () => Promise<Uint8Array>
}

/** One app launch: a new process, with the deferring ledger the app uses. */
const launch = (
    storage: FakeKeychainStorage,
    rawLedger: MigrationLedger,
    { upstreamRead }: LaunchOptions = {},
) => {
    resetDeferredRevisions()
    const ledger = withDeferredRevisions(rawLedger)
    const provider = WithMigrations(
        {},
        { migrations: { ledger, autoRun: false } },
    ) as { migrations: MigrationsApi }
    WithPeraKeystorePreflight(provider, {
        keystore: { storage },
        migrations: { ledger },
    })
    provider.migrations.register({
        module: UPSTREAM_KEYSTORE_MODULE_ID,
        context: () => ({
            storage,
            subtle: globalThis.crypto.subtle,
            masterKeyForRead: upstreamRead ?? (() => readMasterKey()),
        }),
        migrations: upstreamMigrations,
    })
    WithPeraKeystoreRepairs(
        { ...provider, deviceInfo: { getDevicePlatform: () => 'ios' } },
        { keystore: { storage } },
    )
    return provider.migrations.run()
}

const metadataOf = (storage: FakeKeychainStorage, id: string) => {
    const raw = storage.getString(METADATA_PREFIX + id)
    return raw === undefined ? undefined : decode(raw)
}

/** What the app sees: the engine lists `k/` only, and needs `m/` to read bytes. */
const visibleState = (storage: FakeKeychainStorage) => {
    const listed = storage
        .getAllKeys()
        .filter(key => key.startsWith(METADATA_PREFIX))
        .map(key => decode(storage.getString(key)!))
    const entropy = listed.find(
        key =>
            key.type === 'secret-key' &&
            (key.metadata as Record<string, unknown>)?.parentKeyId ===
                WALLET_ID &&
            (key.metadata as Record<string, unknown>)?.entropyKey === true,
    )
    return {
        rootListed: metadataOf(storage, WALLET_ID)?.type === 'hd-root-key',
        entropyListed: entropy !== undefined,
        entropyReadable:
            entropy !== undefined &&
            storage.getString(MATERIAL_PREFIX + entropy.id) !== undefined,
        strandedFlat: storage
            .getAllKeys()
            .filter(
                key =>
                    !key.startsWith(METADATA_PREFIX) &&
                    !key.startsWith(MATERIAL_PREFIX) &&
                    SEVEN_ZERO_HD_WALLET.some(record => record.id === key),
            )
            .sort(),
    }
}

describe('7.0.x HD wallet through the 7.1+ keystore conversion', () => {
    let storage: FakeKeychainStorage
    let ledger: MigrationLedger

    beforeEach(async () => {
        vi.clearAllMocks()
        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())
        ledger = memoryLedger()
        storage = fakeStorage({})
        for (const record of SEVEN_ZERO_HD_WALLET) {
            storage.set(
                record.id as string,
                await sealCanary13Record(
                    globalThis.crypto.subtle,
                    MASTER_KEY,
                    record,
                ),
            )
        }
    })

    it('baseline: root and entropy both land in k/ + m/', async () => {
        await launch(storage, ledger)

        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })

    it('holds adoption back on a falsey Keychain read and adopts everything on the next launch', async () => {
        const falsey = async () => {
            throw new MasterKeyNotFoundError()
        }
        await launch(storage, ledger, { upstreamRead: falsey })

        expect(visibleState(storage).strandedFlat).toEqual([
            ENTROPY_ID,
            WALLET_ID,
            'pera.pinCode',
        ])
        const held = await ledger.read()
        expect(held[UPSTREAM_KEYSTORE_MODULE_ID]?.id).toBe(1)
        expect(held[REPAIRS_MODULE_ID]).toBeUndefined()

        await launch(storage, ledger)

        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })

    it('holds preflight and adoption back when preflight reads no master key', async () => {
        readMasterKey.mockRejectedValueOnce(new MasterKeyNotFoundError())

        await launch(storage, ledger)

        const held = await ledger.read()
        expect(held[PREFLIGHT_MODULE_ID]?.id ?? 0).toBeLessThan(
            preflightMigrations.at(-1)!.id,
        )
        expect(held[UPSTREAM_KEYSTORE_MODULE_ID]?.id).toBe(1)
        expect(visibleState(storage).rootListed).toBe(false)

        await launch(storage, ledger)

        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })

    it('recovers a wallet 7.1.x already stranded, with adoption ledgered', async () => {
        const appliedAt = '2026-06-01T00:00:00.000Z'
        await ledger.write(PREFLIGHT_MODULE_ID, {
            id: preflightMigrations.at(-1)!.id,
            name: preflightMigrations.at(-1)!.name,
            appliedAt,
        })
        await ledger.write(UPSTREAM_KEYSTORE_MODULE_ID, {
            id: upstreamMigrations.at(-1)!.id,
            name: upstreamMigrations.at(-1)!.name,
            appliedAt,
        })

        await launch(storage, ledger)

        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })

    it('recovers the entropy when one write fails while upstream adopts it', async () => {
        const set = storage.set.bind(storage)
        let failed = false
        storage.set = (key, value) => {
            if (!failed && key === MATERIAL_PREFIX + ENTROPY_ID) {
                failed = true
                throw new Error('MMKV write failed')
            }
            set(key, value)
        }
        await launch(storage, ledger)

        expect(failed).toBe(true)
        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })

    it('recovers on the next launch when every Keychain read comes back empty', async () => {
        readMasterKey.mockRejectedValue(new MasterKeyNotFoundError())
        await launch(storage, ledger)

        expect(visibleState(storage).entropyListed).toBe(false)

        readMasterKey.mockImplementation(async () => MASTER_KEY.slice())
        await launch(storage, ledger)

        expect(visibleState(storage)).toMatchObject({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
        })
    })

    it('a process killed mid-adoption finishes on the next launch', async () => {
        const set = storage.set.bind(storage)
        let killed = false
        storage.set = (key, value) => {
            if (!killed && key === MATERIAL_PREFIX + ENTROPY_ID) {
                killed = true
                throw Object.assign(new Error('killed'), { fatal: true })
            }
            set(key, value)
        }
        // A kill never lets `up` resolve, so model it as a run that rejects.
        const adopt = upstreamMigrations.find(
            migration => migration.name === 'adopt-flat-records',
        )!
        const originalUp = adopt.up
        adopt.up = async (context, utils) => {
            await originalUp(context, utils)
            if (killed) throw new Error('process killed before ledger write')
        }
        try {
            await launch(storage, ledger).catch(() => undefined)
        } finally {
            adopt.up = originalUp
            storage.set = set
        }
        await launch(storage, ledger)

        expect(visibleState(storage)).toEqual({
            rootListed: true,
            entropyListed: true,
            entropyReadable: true,
            strandedFlat: [],
        })
    })
})
