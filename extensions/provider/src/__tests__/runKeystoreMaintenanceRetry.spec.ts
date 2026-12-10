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

import { describe, expect, test, vi } from 'vitest'

// Own file: the keystore singleton is built once at module load, so a first
// engine that rejects and a second that resolves need their own module graph.

const mocks = vi.hoisted(() => {
    const initFailure = new Error('keystore init failed')
    const control = { failFirstInit: (_error: Error) => {}, built: 0 }
    return {
        initFailure,
        control,
        // The singleton builds its first engine at import: that one fails on demand.
        createEngine: vi.fn(() => {
            control.built += 1
            if (control.built > 1) return { ready: Promise.resolve() }
            const ready = new Promise<void>((_resolve, reject) => {
                control.failFirstInit = reject
            })
            // Mirrors the real engine, which keeps an un-awaited `ready` handled.
            ready.catch(() => {})
            return { ready }
        }),
    }
})

vi.mock('react-native-quick-crypto', () => ({ subtle: {} }))

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    WithKeyStore: () => ({ key: { store: {} } }),
    createReactNativeKeyStore: mocks.createEngine,
    decode: vi.fn(),
    storage: { getAllKeys: () => [], getString: vi.fn() },
}))

vi.mock('../keystore/maintenance', () => ({
    runMaterialRepair: vi.fn(async () => ({ repaired: 0, failed: 0 })),
    readPersistedKeys: () => ({ keys: [], failedIds: [] }),
    runPasskeyCredentialSplit: vi.fn(),
    hasSealedMaterial: () => false,
    readMasterKeyStatus: vi.fn(),
}))

vi.mock('@tanstack/store', () => ({
    Store: class {
        state = { keys: [], status: 'idle' }
        setState(updater: (prev: unknown) => never) {
            this.state = updater(this.state)
        }
    },
}))

vi.mock('before-after-hook', () => ({
    default: { Collection: class {} },
}))

import { getKeystore, runKeystoreMaintenance } from '../singleton'

const deps = { deriveKeygenSeed: (entropy: Uint8Array) => entropy }

describe('runKeystoreMaintenance retry', () => {
    test('builds a fresh keystore on the next call after its initialisation rejected', async () => {
        const firstAttempt = runKeystoreMaintenance(deps)
        mocks.control.failFirstInit(mocks.initFailure)
        await expect(firstAttempt).rejects.toBe(mocks.initFailure)
        await expect(getKeystore().ready).rejects.toBe(mocks.initFailure)

        await expect(runKeystoreMaintenance(deps)).resolves.toBeDefined()

        await expect(getKeystore().ready).resolves.toBeUndefined()
        expect(mocks.control.built).toBe(2)
    })
})
