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
import { resolve } from 'node:path'
import { vi } from 'vitest'

// oxlint-disable-next-line pera/typed-domain-errors -- stands in for the keystore package's own plain error class
export class MasterKeyNotFoundError extends Error {}

export type KeychainFake = ReturnType<typeof createKeychainFake>

export const createKeychainFake = () => {
    const items = new Map<string, string>()
    return {
        items,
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
    createMasterKey: () => Promise<Buffer>
}

/**
 * Evaluates the patched dist `crypto.js` against a Keychain fake. The package
 * is externalised, so `vi.mock` cannot reach its `react-native-keychain`
 * import; its imports are passed in as parameters instead.
 */
export const loadPatchedCrypto = (keychain: KeychainFake): PatchedCrypto => {
    const source = readFileSync(
        resolve(
            __dirname,
            '../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/crypto.js',
        ),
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
        `${source}\nreturn { MASTER_KEY_SERVICES, destroyMasterKey, readMasterKey, createMasterKey }`,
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
    ) as PatchedCrypto
}
