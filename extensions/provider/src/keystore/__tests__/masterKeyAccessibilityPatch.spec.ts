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

import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    createKeychainFake,
    keystorePackage,
    loadPatchedCrypto,
    type KeychainFake,
} from './patchedKeystoreCrypto'

const KEY = 'cc'.repeat(32)
const MAIN = 'app-secret'
const TEE = 'app-secret-tee'
const DEVICE_ONLY = 'AccessibleAfterFirstUnlockThisDeviceOnly'
const TEE_STORAGE = 'KeystoreAESGCM_NoAuth_TEE'

const writtenOptions = (keychain: KeychainFake): unknown[] =>
    keychain.setGenericPassword.mock.calls.map(call => call[2])

const triggerSlowRead = async (
    crypto: ReturnType<typeof loadPatchedCrypto>,
    keychain: KeychainFake,
): Promise<void> => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(5_000)
    await crypto.readMasterKey()
    await vi.waitFor(() =>
        expect(keychain.setGenericPassword).toHaveBeenCalled(),
    )
}

describe('patched master key accessibility', () => {
    let keychain: KeychainFake

    beforeEach(() => {
        vi.restoreAllMocks()
        keychain = createKeychainFake()
    })

    describe('on iOS', () => {
        const load = () => loadPatchedCrypto(keychain, 'ios')

        it('creates a new key that stays on this device', async () => {
            await load().createMasterKey()

            expect(writtenOptions(keychain)).toStrictEqual([
                { service: MAIN, accessible: DEVICE_ONLY },
            ])
        })

        it('keeps the copy made after a slow read on this device', async () => {
            keychain.items.set(MAIN, KEY)

            await triggerSlowRead(load(), keychain)

            expect(writtenOptions(keychain)).toStrictEqual([
                {
                    service: TEE,
                    storage: TEE_STORAGE,
                    accessible: DEVICE_ONLY,
                },
            ])
            expect(keychain.items.get(MAIN)).toBe(KEY)
            expect(keychain.resetGenericPassword).not.toHaveBeenCalled()
        })

        it('keeps a restored key on this device', async () => {
            await load().restoreMasterKey(Buffer.from(KEY, 'hex'))

            expect(writtenOptions(keychain)).toStrictEqual([
                {
                    service: TEE,
                    storage: TEE_STORAGE,
                    accessible: DEVICE_ONLY,
                },
            ])
        })

        it('leaves a biometric key unlocked-only, as before', async () => {
            await load().createMasterKey({ biometrics: true })

            expect(writtenOptions(keychain)).toStrictEqual([
                expect.objectContaining({
                    accessible: 'AccessibleWhenUnlockedThisDeviceOnly',
                    accessControl: 'BiometryAny',
                }),
            ])
        })

        it.each([MAIN, TEE])(
            'returns the key already in %s without writing',
            async service => {
                keychain.items.set(service, KEY)

                const key = await load().createMasterKey()

                expect(key.toString('hex')).toBe(KEY)
                expect(keychain.setGenericPassword).not.toHaveBeenCalled()
                expect(keychain.resetGenericPassword).not.toHaveBeenCalled()
            },
        )

        it('writes nothing while the Keychain is locked', async () => {
            const locked = Object.assign(new Error('not allowed'), {
                code: '-25308',
            })
            keychain.getGenericPassword.mockRejectedValue(locked)

            await expect(load().createMasterKey()).rejects.toThrow()

            expect(keychain.setGenericPassword).not.toHaveBeenCalled()
            expect(keychain.resetGenericPassword).not.toHaveBeenCalled()
        })

        it('never names an accessibility when reading or deleting', async () => {
            keychain.items.set(MAIN, KEY)
            const crypto = load()

            await crypto.readMasterKey()
            await crypto.readMasterKeyOfGeneration(1)
            await crypto.destroyMasterKey()

            const calls = [
                ...keychain.getGenericPassword.mock.calls,
                ...keychain.resetGenericPassword.mock.calls,
            ]
            for (const [options] of calls) {
                expect(options).not.toHaveProperty('accessible')
            }
        })
    })

    describe('on Android', () => {
        const load = () => loadPatchedCrypto(keychain, 'android')

        it('creates a key with the same options as before', async () => {
            await load().createMasterKey()

            expect(writtenOptions(keychain)).toStrictEqual([{ service: MAIN }])
        })

        it('copies after a slow read with the same options as before', async () => {
            keychain.items.set(MAIN, KEY)

            await triggerSlowRead(load(), keychain)

            expect(writtenOptions(keychain)).toStrictEqual([
                { service: TEE, storage: TEE_STORAGE },
            ])
        })

        it('restores with the same options as before', async () => {
            await load().restoreMasterKey(Buffer.from(KEY, 'hex'))

            expect(writtenOptions(keychain)).toStrictEqual([
                { service: TEE, storage: TEE_STORAGE },
            ])
        })
    })

    // What the guarantees above lean on. A react-native-keychain bump that
    // changes either one has to revisit them.
    describe('react-native-keychain on iOS', () => {
        const native = readFileSync(
            resolve(
                dirname(
                    createRequire(realpathSync(keystorePackage)).resolve(
                        'react-native-keychain/package.json',
                    ),
                ),
                'ios/RNKeychainManager/RNKeychainManager.m',
            ),
            'utf8',
        )

        it('knows the value a new key is written with', () => {
            expect(native).toContain(
                `@"${DEVICE_ONLY}": (__bridge NSString *)kSecAttr${DEVICE_ONLY}`,
            )
        })

        // One mention in the whole file, on the insert, so no query or filter
        // can be naming it whatever form that takes.
        it('matches on accessibility in no query, so older keys are found', () => {
            expect(native.match(/\bkSecAttrAccessible\b/g)).toHaveLength(1)
            expect(native).toContain(
                'mAttributes[(__bridge NSString *)kSecAttrAccessible] =',
            )
        })
    })
})
