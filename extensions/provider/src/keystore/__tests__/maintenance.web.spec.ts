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

import 'fake-indexeddb/auto'
import { createIndexedDBDriver } from '@algorandfoundation/keystore-web'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
    discardUnreadableMasterKey,
    hasKeyMaterial,
    hasSealedMaterial,
    isMasterKeyReadError,
    isOnlyDeviceSecretSealed,
    readMasterKeyStatus,
    readSharedKeys,
    removeUnreadableDeviceSecrets,
    runPasskeyCredentialSplit,
    writePasskeyCredential,
} from '../maintenance.web'

describe('maintenance (web)', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    // The extension's passkeys hold no material of their own, so none of them
    // may be spared by the wallet-removal cascade.
    test('reports no key material and splits nothing', async () => {
        expect(hasKeyMaterial('anything')).toBe(false)
        await expect(runPasskeyCredentialSplit()).resolves.toEqual({
            split: [],
            normalized: [],
            failed: [],
        })
    })

    test('has no sealed material and no master key to check', async () => {
        expect(hasSealedMaterial()).toBe(false)
        expect(isOnlyDeviceSecretSealed()).toBe(false)
        await expect(readMasterKeyStatus()).resolves.toEqual({
            result: { status: 'absent' },
            copyFaults: [],
        })
    })

    test('never discards a master key or classifies an error as a key read', async () => {
        await expect(discardUnreadableMasterKey()).resolves.toBe(false)
        expect(removeUnreadableDeviceSecrets(['missing'])).toBe(false)
        expect(isMasterKeyReadError(new Error('boom'))).toBe(false)
    })

    test('reads the keys another page has written since, with the wallet locked', async () => {
        await expect(readSharedKeys()).resolves.toEqual([])
        const otherPage = createIndexedDBDriver({
            host: globalThis.crypto.subtle,
            masterKey: () => Promise.reject(new Error('locked')),
        })
        await otherPage.ready
        const key = { id: 'k1', type: 'ed25519', algorithm: 'EdDSA' }

        await otherPage.putMeta(key as never)
        await expect(readSharedKeys()).resolves.toEqual([key])

        await otherPage.remove('k1')
        await expect(readSharedKeys()).resolves.toEqual([])
    })

    test('opens the database again after an open that failed, and then keeps it open', async () => {
        vi.resetModules()
        const page = await import('../maintenance.web')
        const open = vi
            .spyOn(globalThis.indexedDB, 'open')
            .mockImplementationOnce(() => {
                throw new Error('cannot open')
            })

        await expect(page.readSharedKeys()).rejects.toThrow('cannot open')
        await expect(page.readSharedKeys()).resolves.toEqual([])
        await expect(page.readSharedKeys()).resolves.toEqual([])

        expect(open).toHaveBeenCalledTimes(2)
    })

    test('opens the database again after a read that failed', async () => {
        const read = vi
            .spyOn(IDBDatabase.prototype, 'transaction')
            .mockImplementationOnce(() => {
                throw new Error('connection lost')
            })
        const open = vi.spyOn(globalThis.indexedDB, 'open')

        await expect(readSharedKeys()).rejects.toThrow('connection lost')
        await expect(readSharedKeys()).resolves.toEqual([])

        expect(read).toHaveBeenCalledTimes(2)
        expect(open).toHaveBeenCalledOnce()
    })

    test('refuses to write a native passkey credential', async () => {
        await expect(
            writePasskeyCredential(new Uint8Array(32), 'cred-1', {}),
        ).rejects.toThrow('native provider only')
    })
})
