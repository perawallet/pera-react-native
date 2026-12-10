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

import type { Optional, SecretKind } from '@perawallet/wallet-core-shared'
import {
    liftSecrets,
    type Canary13Record,
    type LiftedMaterial,
} from './canary13'
import { isPasskeyCredentialType } from '../passkeyCredentials/passkeyCredentialTypes'

export const metadataOf = (record: {
    metadata?: unknown
}): Record<string, unknown> =>
    record.metadata && typeof record.metadata === 'object'
        ? (record.metadata as Record<string, unknown>)
        : {}

/** A BIP39 wallet root; an algo25 `seed` is not one, and its child would stay stranded. */
export const isHdRoot = (record: Canary13Record): boolean =>
    record.type === 'hd-root-key' ||
    (record.type === 'seed' && metadataOf(record).scheme === 'bip39')

export const isEntropyRecord = (record: Canary13Record): boolean => {
    const meta = metadataOf(record)
    return (
        record.type === 'secret-key' &&
        meta.entropyKey === true &&
        typeof meta.parentKeyId === 'string'
    )
}

/** The record's own top-level material, when that is the only secret it carries. */
export const soleOwnMaterial = (
    record: Canary13Record,
    storageKey: string,
): Optional<Uint8Array> => {
    const own = record.privateKey ?? record.seed
    if (!(own instanceof Uint8Array)) return undefined
    const lifted: LiftedMaterial[] = []
    liftSecrets(record, storageKey, lifted)
    if (lifted.length !== 1 || lifted[0].bytes !== own) return undefined
    return own
}

/** iOS reads these at their bare id, so a flat copy is where they belong. */
export const isPasskeyCredentialRecord = (record: Canary13Record): boolean =>
    isPasskeyCredentialType(record.type) ||
    (record as { privateKeyEnc?: unknown }).privateKeyEnc !== undefined

export const secretKindOf = (record: Canary13Record): SecretKind => {
    if (isPasskeyCredentialRecord(record)) return 'passkey-credential'
    if (isHdRoot(record) || isEntropyRecord(record) || record.type === 'seed') {
        return 'seed'
    }
    return 'signing-key'
}
