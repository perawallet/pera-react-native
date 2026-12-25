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
    MATERIAL_PREFIX,
    decode as keystoreDecode,
    openData as keystoreOpenData,
    storage as keystoreStorage,
} from '@algorandfoundation/react-native-keystore'
import type { Key } from '@algorandfoundation/keystore-core'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'
import {
    isNativeProviderRecordPayload,
    openNativeProviderRecord,
} from './nativeProviderRecord'
import {
    scanFlatKeystore,
    type FlatKeystoreStorage,
    type ScanFlatKeystoreDeps,
} from './scanFlatKeystore'

/**
 * Reads the **flat bare-id records the credential providers own**: every iOS
 * passkey credential, and an Android one that `splitFlatPasskeyCredentials`
 * has not moved into `k/`+`m/` yet. The reactive keystore store holds the split
 * layout, so a caller after every credential reads both.
 *
 * Two writers seal these records and both are read here, because which one
 * wrote a given credential depends on how it got there:
 *
 * - the credential provider's own `{iv, tag, content}` envelope
 *   (`sealNativeProviderRecord`, and the repair that rematerialised it), and
 * - the keystore's `sealData` `{iv, content}`, with the GCM tag inside the
 *   ciphertext, which is what a credential minted on-device carries.
 *
 * Like {@link readFlaggedPasskeyCredentials} this never rejects: a keychain
 * that will not open must degrade to "nothing found", and `isComplete` is what
 * carries that apart from a genuinely empty keystore.
 */

export type { FlatKeystoreStorage }

export type ReadFlatKeystoreRecordsDeps = ScanFlatKeystoreDeps & {
    /** Callers supply this: `react-native-quick-crypto` is not a dependency of
     *  this package and every caller already has a `SubtleCrypto`. */
    subtle: SubtleCrypto
    /** The keystore's envelope opener and codec. Injectable because the
     *  keystore package's own module graph pulls MMKV, which will not load in
     *  a unit test. */
    openData?: (
        subtle: SubtleCrypto,
        key: Uint8Array,
        payload: string,
    ) => Promise<string>
    decode?: (data: string) => unknown
}

export type FlatKeystoreRecordScan = {
    keys: Key[]
    /** False when an entry could not be listed, read or opened — without it an
     *  empty `keys` cannot be told apart from a keystore holding none. */
    isComplete: boolean
}

/** The provider envelope carries byte fields as JSON number arrays; the
 *  keystore codec already hands back `Uint8Array`. Everything downstream reads
 *  them as bytes. */
const toBytes = (value: unknown): Optional<Uint8Array> => {
    if (value instanceof Uint8Array) return value
    if (Array.isArray(value) && value.every(byte => typeof byte === 'number')) {
        return Uint8Array.from(value as number[])
    }
    return undefined
}

const toKey = (record: unknown): Nullable<Key> => {
    if (typeof record !== 'object' || record === null) return null
    const candidate = record as Partial<Key> & { publicKey?: unknown }
    if (typeof candidate.id !== 'string' || candidate.id.length === 0) {
        return null
    }

    const publicKey = toBytes(candidate.publicKey)
    return {
        ...(candidate as Key),
        ...(publicKey ? { publicKey } : {}),
    } as Key
}

export const readFlatKeystoreRecords = async ({
    subtle,
    openData = keystoreOpenData,
    decode = keystoreDecode,
    ...scanDeps
}: ReadFlatKeystoreRecordsDeps): Promise<FlatKeystoreRecordScan> => {
    const keys: Key[] = []
    const isComplete = await scanFlatKeystore(
        scanDeps,
        async (payload, masterKey) => {
            const record = isNativeProviderRecordPayload(payload)
                ? await openNativeProviderRecord(subtle, masterKey, payload)
                : decode(await openData(subtle, masterKey, payload))
            const key = toKey(record)
            if (key) keys.push(key)
        },
    )
    return { keys, isComplete }
}

/** Entry ids only, nothing decrypted, so it is cheap to compare on every
 *  return to the foreground. */
export const keystoreEntriesFingerprint = (
    storage: Pick<FlatKeystoreStorage, 'getAllKeys'> = keystoreStorage,
): string => {
    try {
        return storage
            .getAllKeys()
            .filter(key => !key.startsWith(MATERIAL_PREFIX))
            .sort()
            .join('\n')
    } catch {
        return ''
    }
}
