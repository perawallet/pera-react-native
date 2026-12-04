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
    mlDsaPasskey,
    type MlDsaPasskeySecret,
    type PqePasskey,
} from '@perawallet/wallet-extension-pq-enterprise'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import {
    decodeFromBase64,
    encodeToBase64,
} from '@perawallet/wallet-core-shared'
import { keystoreSubtle } from '@perawallet/wallet-extension-provider'
import type { PqeStoredPasskey } from '../models'

const SEED_BYTES = 32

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

export const newPasskeySeed = (): Uint8Array =>
    crypto.getRandomValues(new Uint8Array(SEED_BYTES))

/** Seals the seed under the keystore master key, then wipes it: build the passkey before sealing. */
export const sealPasskey = async (
    secret: MlDsaPasskeySecret,
): Promise<PqeStoredPasskey> => {
    try {
        const sealedSeed = await withMasterKey(masterKey =>
            sealData(keystoreSubtle, masterKey, encodeToBase64(secret.seed)),
        )
        return { rpId: secret.rpId, userHandle: secret.userHandle, sealedSeed }
    } finally {
        zeroBytes(secret.seed)
    }
}

export const openPasskey = async (
    stored: PqeStoredPasskey,
): Promise<PqePasskey> => {
    const seed = decodeFromBase64(
        await withMasterKey(masterKey =>
            openData(keystoreSubtle, masterKey, stored.sealedSeed),
        ),
    )
    try {
        return mlDsaPasskey({
            seed,
            rpId: stored.rpId,
            userHandle: stored.userHandle,
        })
    } finally {
        zeroBytes(seed)
    }
}
