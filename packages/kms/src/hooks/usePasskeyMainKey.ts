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

import type { KeyId } from '@algorandfoundation/keystore-core'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { entropyChildIdOf } from '../utils'
import { KeyManagementError } from '../errors'
import {
    findPasskeyMainKey,
    generatePasskeyMainKey,
    isPasskeyMainKey,
    PASSKEY_MAIN_KEY_SCHEME,
    passkeyMainKeyId,
} from '../core/passkeyMainKey'
import { useKMSService } from './useKMSServices'

// Shared with `repairs/0003-mint-passkey-main-key`, which back-fills the same
// key for wallets that predate this hook.
export {
    findPasskeyMainKey,
    generatePasskeyMainKey,
    isPasskeyMainKey,
    PASSKEY_MAIN_KEY_SCHEME,
    passkeyMainKeyId,
}

export type UsePasskeyMainKeyResult = {
    ensurePasskeyMainKey: (seedKeyId: KeyId) => Promise<KeyId>
}

export const usePasskeyMainKey = (): UsePasskeyMainKeyResult => {
    const { keyStore } = useKMSService()

    const ensurePasskeyMainKey = async (seedKeyId: KeyId): Promise<KeyId> => {
        const existing = findPasskeyMainKey()
        if (existing) return existing.id

        // The BIP39 entropy child, never the XHD root: `generateDP256Main`
        // PBKDF2s the parent's stored bytes as-is, and the 96-byte extended
        // root is not what the passkey hierarchy is defined against.
        const entropyChildId = entropyChildIdOf(
            seedKeyId,
            getKeystoreStore().state.keys,
        )
        if (!entropyChildId) {
            throw new KeyManagementError(
                `Seed ${seedKeyId} has no entropy child to derive a passkey main key from`,
            )
        }

        return generatePasskeyMainKey(keyStore, seedKeyId, entropyChildId)
    }

    return { ensurePasskeyMainKey }
}
