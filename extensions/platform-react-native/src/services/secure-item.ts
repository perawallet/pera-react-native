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

import * as Keychain from 'react-native-keychain'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SecureItemService } from '@perawallet/wallet-extension-platform'

const ACCOUNT = 'pera'
// Android only; iOS ignores it. Some StrongBox chips take about a second per
// AES operation, and these items are read on every unlock.
const ANDROID_STORAGE = 'KeystoreAESGCM_NoAuth_TEE'

export class RNSecureItemService implements SecureItemService {
    async read(service: string): Promise<Nullable<Uint8Array>> {
        const credentials = await Keychain.getGenericPassword({ service })
        if (!credentials) return null
        return hexToBytes(credentials.password)
    }

    async write(service: string, bytes: Uint8Array): Promise<void> {
        const result = await Keychain.setGenericPassword(
            ACCOUNT,
            bytesToHex(bytes),
            {
                service,
                accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
                storage: ANDROID_STORAGE as Keychain.STORAGE_TYPE,
            },
        )
        if (!result) {
            throw new Error(`Keychain refused to store ${service}`)
        }
    }

    async remove(service: string): Promise<void> {
        await Keychain.resetGenericPassword({ service })
    }
}
