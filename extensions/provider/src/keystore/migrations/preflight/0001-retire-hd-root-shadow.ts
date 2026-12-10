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

import type { Migration } from '@algorandfoundation/provider-migrations'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import type { PeraMigrationContext } from '../types'

/**
 * The superset `configureParentKey` (`@perawallet/wallet-core-passkeys`) scans
 * when it picks the provider's derivation root, kept in step with
 * `migrateKeystoreLayout`'s copy of the same set. Erring wide is deliberate:
 * one shadow too many is a redundant ciphertext, one too few is a record
 * upstream's adoption pass then mangles.
 */
const HD_ROOT_SHADOW_TYPES: ReadonlySet<string> = new Set([
    'hd-root-key',
    'xhd-root-key',
    'hd-seed',
    'seed',
])

/**
 * A bare-id copy of a `k/` + `m/` pair whose `k/` record is an HD root. Decided
 * from the plaintext `k/` record alone: nothing is decrypted.
 */
export const isHdRootShadow = (
    storage: Pick<KeychainStorage, 'getString'>,
    key: string,
): boolean => {
    if (key.startsWith(METADATA_PREFIX)) return false
    if (key.startsWith(MATERIAL_PREFIX)) return false

    const meta = storage.getString(METADATA_PREFIX + key)
    if (!meta) return false
    if (!storage.getString(MATERIAL_PREFIX + key)) return false

    let type: unknown
    try {
        type = (JSON.parse(meta) as { type?: unknown }).type
    } catch {
        return false
    }
    return typeof type === 'string' && HD_ROOT_SHADOW_TYPES.has(type)
}

/**
 * Retires the bare-id HD-root copy Pera used to keep for the Android and iOS
 * credential providers.
 *
 * Both providers now read `k/` + `m/` directly, so the duplicate is redundant.
 * It is also dangerous: upstream's `adopt-flat-records` treats every non-`k/`/
 * `m/` key as a legacy flat record and writes it over both `k/<id>` and
 * `m/<id>` unconditionally. The shadow carries only `{id, type, algorithm,
 * seed}`, so the real record loses `publicKey`, `metadata.scheme` and
 * `bip44Path`; without `scheme`, `seedSchemeOf` (`@perawallet/wallet-core-kms`)
 * returns `null` and the root stops being recognised as a wallet seed key.
 *
 * The layout migration that wrote the shadow sealed the same bytes into
 * `m/<id>` and read them back before keeping it, so a genuine shadow proves
 * byte for byte. One that does not means one copy went bad and neither can be
 * trusted over the other: the shadow is declined and kept, and adoption never
 * sees it (`withPeraKeystorePreflight`).
 *
 * The shadow is removed only when the split pair it duplicates is present.
 * When it is not, the flat record may be the only copy of the key, so it is
 * left for adoption.
 */
export const migration: Migration<PeraMigrationContext> = {
    id: 1,
    name: 'retire-hd-root-shadow',
    up: ({ storage }: PeraMigrationContext): void => {
        for (const key of storage.getAllKeys()) {
            if (isHdRootShadow(storage, key)) storage.remove(key)
        }
    },
}
