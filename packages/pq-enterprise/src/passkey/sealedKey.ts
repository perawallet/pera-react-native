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

import {
    openData,
    readMasterKey,
    sealData,
} from '@algorandfoundation/react-native-keystore'
import {
    b64urlToBytes,
    bytesToB64url,
} from '@perawallet/wallet-core-passkeys/webauthn'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { keystoreSubtle } from '@perawallet/wallet-extension-provider'
import type { PqeStoredPasskey } from '../models'
import { importPasskeyKey, type PqePasskeyKey } from './softwarePasskey'

const withMasterKey = async <T>(
    run: (masterKey: Uint8Array) => Promise<T>,
): Promise<T> => {
    const masterKey = await readMasterKey()
    try {
        return await run(masterKey)
    } finally {
        zeroBytes(masterKey)
    }
}

export const sealPasskey = async (
    key: PqePasskeyKey,
    pkcs8: Uint8Array,
): Promise<PqeStoredPasskey> => {
    try {
        const sealedPrivateKey = await withMasterKey(masterKey =>
            sealData(keystoreSubtle, masterKey, bytesToB64url(pkcs8)),
        )
        return {
            userHandle: key.userHandle,
            publicKeyXY: bytesToB64url(key.publicKeyXY),
            sealedPrivateKey,
        }
    } finally {
        zeroBytes(pkcs8)
    }
}

export const openPasskey = async (
    stored: PqeStoredPasskey,
): Promise<PqePasskeyKey> => {
    const pkcs8 = b64urlToBytes(
        await withMasterKey(masterKey =>
            openData(keystoreSubtle, masterKey, stored.sealedPrivateKey),
        ),
    )
    try {
        return await importPasskeyKey(
            keystoreSubtle,
            pkcs8,
            b64urlToBytes(stored.publicKeyXY),
            stored.userHandle,
        )
    } finally {
        zeroBytes(pkcs8)
    }
}
