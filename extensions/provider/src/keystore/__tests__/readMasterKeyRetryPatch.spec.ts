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
import {
    createKeychainFake,
    loadPatchedCrypto,
    type KeychainFake,
    type PatchedCrypto,
} from './patchedKeystoreCrypto'

const KEY = 'bb'.repeat(32)
const TEE = 'app-secret-tee'
const STRONGBOX = 'app-secret'

const keychainError = (code: string): Error =>
    Object.assign(new Error(`Wrapped error: ${code}`), { code })

const failReads = (
    keychain: KeychainFake,
    service: string,
    errors: Error[],
): void => {
    const read = keychain.getGenericPassword.getMockImplementation()!
    const pending = [...errors]
    keychain.getGenericPassword.mockImplementation(async options => {
        if (options.service === service && pending.length > 0) {
            throw pending.shift()
        }
        return read(options)
    })
}

const servicesRead = (keychain: KeychainFake): string[] =>
    keychain.getGenericPassword.mock.calls.map(([options]) => options.service)

describe('patched readMasterKey retry', () => {
    let keychain: KeychainFake
    let crypto: PatchedCrypto

    beforeEach(() => {
        vi.restoreAllMocks()
        keychain = createKeychainFake()
        crypto = loadPatchedCrypto(keychain)
    })

    it('reads the TEE copy again when its first read fails', async () => {
        keychain.items.set(TEE, KEY)
        failReads(keychain, TEE, [keychainError('E_CRYPTO_FAILED')])

        const key = await crypto.readMasterKey()

        expect(key.toString('hex')).toBe(KEY)
        expect(servicesRead(keychain)).toEqual([TEE, TEE])
    })

    it('reads the StrongBox copy again when its first read fails', async () => {
        keychain.items.set(STRONGBOX, KEY)
        failReads(keychain, STRONGBOX, [keychainError('E_CRYPTO_FAILED')])

        const key = await crypto.readMasterKey()

        expect(key.toString('hex')).toBe(KEY)
        expect(servicesRead(keychain)).toEqual([TEE, STRONGBOX, STRONGBOX])
    })

    it('rejects with the second error when the StrongBox read fails twice', async () => {
        keychain.items.set(STRONGBOX, KEY)
        const second = keychainError('E_CRYPTO_FAILED')
        failReads(keychain, STRONGBOX, [
            keychainError('E_CRYPTO_FAILED'),
            second,
        ])

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).toBe(second)
        expect(servicesRead(keychain)).toEqual([TEE, STRONGBOX, STRONGBOX])
    })

    it('reads each copy at most twice when both keep failing', async () => {
        keychain.items.set(TEE, KEY)
        keychain.items.set(STRONGBOX, KEY)
        const failing = (): Error => keychainError('E_CRYPTO_FAILED')
        failReads(keychain, TEE, [failing(), failing(), failing(), failing()])
        failReads(keychain, STRONGBOX, [failing(), failing()])

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).toBeInstanceOf(AggregateError)
        expect(servicesRead(keychain)).toEqual([
            TEE,
            TEE,
            STRONGBOX,
            STRONGBOX,
            TEE,
        ])
    })

    it('reads the TEE copy at most twice when it fails and no StrongBox copy exists', async () => {
        keychain.items.set(TEE, KEY)
        const failing = (): Error => keychainError('E_CRYPTO_FAILED')
        failReads(keychain, TEE, [failing(), failing(), failing(), failing()])
        keychain.items.delete(STRONGBOX)

        await crypto.readMasterKey().catch(error => error)

        expect(servicesRead(keychain)).toEqual([TEE, TEE, STRONGBOX, TEE])
    })

    it('does not repeat a read that fails with another code', async () => {
        keychain.items.set(STRONGBOX, KEY)
        failReads(keychain, STRONGBOX, [
            keychainError('E_KEYSTORE_ACCESS_ERROR'),
        ])

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).toMatchObject({ code: 'E_KEYSTORE_ACCESS_ERROR' })
        expect(servicesRead(keychain)).toEqual([TEE, STRONGBOX])
    })

    it('does not repeat a biometric read, whose cancelled prompt fails the same way', async () => {
        keychain.items.set(STRONGBOX, KEY)
        failReads(keychain, STRONGBOX, [keychainError('E_CRYPTO_FAILED')])

        const failure = await crypto
            .readMasterKey({ biometrics: true })
            .catch(error => error)

        expect(failure).toMatchObject({ code: 'E_CRYPTO_FAILED' })
        expect(servicesRead(keychain)).toEqual([STRONGBOX])
    })
})
