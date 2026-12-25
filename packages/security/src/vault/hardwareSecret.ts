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

import { zeroBytes } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    HardwareSecretExistsError,
    HardwareSecretMissingError,
    VaultUnreadableError,
} from './errors'

const SERVICE = 'pera.hardwareSecret'
const SECRET_LENGTH = 32

export const getHardwareSecret = async (): Promise<Uint8Array> => {
    const secret = await getProvider().secureItem.read(SERVICE)
    if (!secret) throw new HardwareSecretMissingError()
    if (secret.length !== SECRET_LENGTH) {
        zeroBytes(secret)
        throw new VaultUnreadableError(
            `hardware secret is ${secret.length} bytes, not ${SECRET_LENGTH}`,
        )
    }
    return secret
}

export const createHardwareSecret = async (): Promise<Uint8Array> => {
    const { secureItem } = getProvider()
    const existing = await secureItem.read(SERVICE)
    if (existing) {
        zeroBytes(existing)
        throw new HardwareSecretExistsError()
    }
    const secret = crypto.getRandomValues(new Uint8Array(SECRET_LENGTH))
    try {
        await secureItem.write(SERVICE, secret)
    } catch (error) {
        zeroBytes(secret)
        throw error
    }
    return secret
}

export const removeHardwareSecret = (): Promise<void> =>
    getProvider().secureItem.remove(SERVICE)
