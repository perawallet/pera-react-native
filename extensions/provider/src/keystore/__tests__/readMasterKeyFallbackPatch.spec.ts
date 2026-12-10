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
    MasterKeyNotFoundError,
    createKeychainFake,
    loadPatchedCrypto,
    type KeychainFake,
    type PatchedCrypto,
} from './patchedKeystoreCrypto'

const KEY = 'bb'.repeat(32)
const TEE = 'app-secret-tee'
const STRONGBOX = 'app-secret'

const failService = (
    keychain: KeychainFake,
    failing: Map<string, Error>,
): void => {
    const read = keychain.getGenericPassword.getMockImplementation()!
    keychain.getGenericPassword.mockImplementation(async options => {
        const error = failing.get(options.service)
        if (error) throw error
        return read(options)
    })
}

const servicesRead = (keychain: KeychainFake): string[] =>
    keychain.getGenericPassword.mock.calls.map(([options]) => options.service)

describe('patched readMasterKey fallback', () => {
    let keychain: KeychainFake
    let crypto: PatchedCrypto

    beforeEach(() => {
        vi.restoreAllMocks()
        keychain = createKeychainFake()
        crypto = loadPatchedCrypto(keychain)
    })

    it('reads the StrongBox copy when the TEE read rejects', async () => {
        keychain.items.set(STRONGBOX, KEY)
        failService(keychain, new Map([[TEE, new Error('E_CRYPTO_FAILED')]]))

        const key = await crypto.readMasterKey()

        expect(key.toString('hex')).toBe(KEY)
    })

    it('skips the TEE copy on later reads in the same launch', async () => {
        keychain.items.set(STRONGBOX, KEY)
        failService(keychain, new Map([[TEE, new Error('E_CRYPTO_FAILED')]]))
        await crypto.readMasterKey()

        await crypto.readMasterKey()

        expect(servicesRead(keychain)).toEqual([TEE, STRONGBOX, STRONGBOX])
    })

    it('rejects with both reasons when neither copy reads', async () => {
        const teeError = new Error('tee failed')
        const strongBoxError = new Error('strongbox failed')
        failService(
            keychain,
            new Map([
                [TEE, teeError],
                [STRONGBOX, strongBoxError],
            ]),
        )

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).toBeInstanceOf(AggregateError)
        expect(failure.errors).toEqual([teeError, strongBoxError])
    })

    it('never reports a failed TEE read as a missing key', async () => {
        const teeError = new Error('tee failed')
        failService(keychain, new Map([[TEE, teeError]]))

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).not.toBeInstanceOf(MasterKeyNotFoundError)
        expect(failure).toBeInstanceOf(AggregateError)
        expect(failure.errors[0]).toBe(teeError)
        expect(failure.errors[1]).toBeInstanceOf(MasterKeyNotFoundError)
        expect(keychain.setGenericPassword).not.toHaveBeenCalled()
    })

    it('keeps a failed TEE copy from reading as missing on the next read of the launch', async () => {
        const teeError = new Error('tee failed')
        failService(keychain, new Map([[TEE, teeError]]))
        await crypto.readMasterKey().catch(() => undefined)

        const failure = await crypto.readMasterKey().catch(error => error)

        expect(failure).not.toBeInstanceOf(MasterKeyNotFoundError)
        expect(failure).toBeInstanceOf(AggregateError)
        expect(failure.errors[0]).toBe(teeError)
        expect(failure.errors[1]).toBeInstanceOf(MasterKeyNotFoundError)
    })

    it('reads the TEE copy again when the StrongBox has none after an earlier TEE failure', async () => {
        keychain.items.set(TEE, KEY)
        keychain.getGenericPassword.mockRejectedValueOnce(
            new Error('device locked'),
        )

        const key = await crypto.readMasterKey()

        expect(key.toString('hex')).toBe(KEY)
    })

    it('recovers on a later read once the TEE failure clears', async () => {
        keychain.items.set(TEE, KEY)
        const failing = new Map([[TEE, new Error('device locked')]])
        failService(keychain, failing)
        await crypto.readMasterKey().catch(() => undefined)
        failing.clear()

        const key = await crypto.readMasterKey()

        expect(key.toString('hex')).toBe(KEY)
    })

    it('still reports a missing key when no copy exists and the TEE read did not fail', async () => {
        await expect(crypto.readMasterKey()).rejects.toBeInstanceOf(
            MasterKeyNotFoundError,
        )
    })

    it('discards a failed TEE read that finishes after destruction without reading the StrongBox copy', async () => {
        keychain.items.set(STRONGBOX, KEY)
        let failRead: (error: Error) => void = () => {}
        keychain.getGenericPassword.mockReturnValueOnce(
            new Promise((_resolve, reject) => {
                failRead = reject
            }),
        )
        const reading = crypto.readMasterKey()
        const staleRead = expect(reading).rejects.toThrow('Master key changed')
        await vi.waitFor(() =>
            expect(keychain.getGenericPassword).toHaveBeenCalledTimes(1),
        )

        await crypto.destroyMasterKey()
        failRead(new Error('tee failed'))
        await staleRead

        expect(servicesRead(keychain)).not.toContain(STRONGBOX)
    })

    it('rewrites the TEE copy after a slow StrongBox read that followed a TEE failure', async () => {
        keychain.items.set(STRONGBOX, KEY)
        keychain.getGenericPassword.mockRejectedValueOnce(
            new Error('E_CRYPTO_FAILED'),
        )
        const now = vi.spyOn(Date, 'now')
        now.mockReturnValueOnce(0).mockReturnValueOnce(5_000)

        await crypto.readMasterKey()

        await vi.waitFor(() => expect(keychain.items.get(TEE)).toBe(KEY))
    })
})
