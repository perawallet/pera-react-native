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

const keychain = vi.hoisted(() => ({
    ACCESS_CONTROL: {},
    ACCESSIBLE: {},
    getGenericPassword: vi.fn(),
    setGenericPassword: vi.fn(),
    resetGenericPassword: vi.fn(),
}))

// The package's `react-native-mmkv` import resolves to the same stub file as
// `react-native-keychain`, so this module mock also answers for it.
vi.mock('react-native-keychain', () => ({
    ...keychain,
    createMMKV: () => ({ getString: () => undefined }),
}))
vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) => new Uint8Array(size).fill(3),
}))

import { Store } from '@tanstack/store'
import type { KeyStoreState } from '@algorandfoundation/keystore-core'
import {
    MasterKeyNotFoundError,
    createReactNativeKeyStore,
    destroyMasterKey,
} from '@algorandfoundation/react-native-keystore'
import { fakeStorage } from '../migrations/__fixtures__/fakeStorage'

// Upstream mints a master key only on `MasterKeyNotFoundError` with an empty
// store; this holds that guard against the patched read.
const createEngine = (initial: Record<string, string>) =>
    createReactNativeKeyStore({
        store: new Store<KeyStoreState>({ keys: [], status: 'idle' }),
        subtle: globalThis.crypto.subtle,
        shims: [],
        storage: fakeStorage(initial),
    })

const generate = (engine: ReturnType<typeof createEngine>) =>
    engine.generate({
        type: 'ed25519',
        algorithm: 'Ed25519',
        extractable: false,
        keyUsages: ['sign', 'verify'],
    })

describe('master key minting guard', () => {
    beforeEach(async () => {
        keychain.getGenericPassword.mockReset().mockResolvedValue(false)
        keychain.setGenericPassword.mockReset().mockResolvedValue(true)
        keychain.resetGenericPassword.mockReset().mockResolvedValue(true)
        // Clears the read path's per-launch memory of which copy exists.
        await destroyMasterKey()
    })

    it('does not mint a key over sealed records when no copy exists', async () => {
        const engine = createEngine({ 'm/orphan': 'sealed' })

        await expect(generate(engine)).rejects.toBeInstanceOf(
            MasterKeyNotFoundError,
        )

        expect(keychain.setGenericPassword).not.toHaveBeenCalled()
    })

    it('does not mint a key over sealed records when a copy exists but cannot be read', async () => {
        keychain.getGenericPassword.mockRejectedValue(
            Object.assign(new Error('read failed'), {
                code: 'E_CRYPTO_FAILED',
            }),
        )
        const engine = createEngine({ 'm/orphan': 'sealed' })

        await expect(generate(engine)).rejects.toThrow()

        expect(keychain.setGenericPassword).not.toHaveBeenCalled()
    })

    it('does not mint a key when a failed copy is all that was found, even with empty storage', async () => {
        keychain.getGenericPassword.mockImplementation(async ({ service }) => {
            if (service === 'app-secret-tee') throw new Error('tee read failed')
            return false
        })
        const engine = createEngine({})

        await expect(generate(engine)).rejects.toBeInstanceOf(AggregateError)

        expect(keychain.setGenericPassword).not.toHaveBeenCalled()
    })

    it('mints once when storage is empty and no copy exists', async () => {
        const engine = createEngine({})

        await generate(engine)

        expect(keychain.setGenericPassword).toHaveBeenCalledTimes(1)
        expect(keychain.setGenericPassword.mock.calls[0][2]).toMatchObject({
            service: 'app-secret',
        })
    })
})
