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

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { vi } from 'vitest'

export const keystorePackage = resolve(
    __dirname,
    '../../../node_modules/@algorandfoundation/react-native-keystore/package.json',
)

// oxlint-disable-next-line pera/typed-domain-errors -- stands in for the keystore package's own plain error class
export class MasterKeyNotFoundError extends Error {}

// The library's own values, which its native side matches as strings.
const ACCESSIBLE = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY:
        'AccessibleAfterFirstUnlockThisDeviceOnly',
}
const ACCESS_CONTROL = {
    BIOMETRY_ANY: 'BiometryAny',
    BIOMETRY_CURRENT_SET: 'BiometryCurrentSet',
}

export type KeychainFake = ReturnType<typeof createKeychainFake>

export const createKeychainFake = () => {
    const items = new Map<string, string>()
    return {
        items,
        ACCESSIBLE,
        ACCESS_CONTROL,
        getGenericPassword: vi.fn(async ({ service }: { service: string }) => {
            const password = items.get(service)
            return password === undefined ? false : { password }
        }),
        setGenericPassword: vi.fn(
            async (
                _user: string,
                password: string,
                { service }: { service: string },
            ) => {
                items.set(service, password)
                return true
            },
        ),
        resetGenericPassword: vi.fn(
            async ({ service }: { service: string }) => {
                items.delete(service)
                return true
            },
        ),
    }
}

export type PatchedCrypto = {
    MASTER_KEY_SERVICES: readonly string[]
    destroyMasterKey: () => Promise<void>
    readMasterKey: (options?: { biometrics?: boolean }) => Promise<Buffer>
    createMasterKey: (options?: { biometrics?: boolean }) => Promise<Buffer>
    restoreMasterKey: (key: Uint8Array) => Promise<void>
    readMasterKeyOfGeneration: (
        generation: number,
    ) => Promise<Buffer | undefined>
}

/**
 * Evaluates the patched dist `crypto.js` against a Keychain fake. The package
 * is externalised, so `vi.mock` cannot reach its `react-native-keychain`
 * import; its imports are passed in as parameters instead.
 */
export const loadPatchedCrypto = (
    keychain: KeychainFake,
    os: 'ios' | 'android' = 'android',
): PatchedCrypto => {
    const source = readFileSync(
        resolve(dirname(keystorePackage), 'dist/storage/crypto.js'),
        'utf8',
    )
        .replace(/^import [\s\S]*?from .*$/gm, '')
        .replace(/^export /gm, '')
    // oxlint-disable-next-line no-new-func -- evaluates the patched dependency file under test
    const factory = new Function(
        'Keychain',
        'MasterKeyNotFoundError',
        'UnlockingError',
        'resolveAuthenticationPrompt',
        'randomBytes',
        'base64',
        'latestKeystoreGeneration',
        'nameInGeneration',
        'Platform',
        `${source}\nreturn { MASTER_KEY_SERVICES, destroyMasterKey, readMasterKey, createMasterKey, restoreMasterKey, readMasterKeyOfGeneration }`,
    )
    return factory(
        keychain,
        MasterKeyNotFoundError,
        Error,
        () => undefined,
        () => new Uint8Array(32),
        {},
        () => 1,
        (name: string) => name,
        { OS: os },
    ) as PatchedCrypto
}
