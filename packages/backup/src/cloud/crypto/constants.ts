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

import type { Argon2idConfig } from '../models'

/**
 * Canonical Argon2id parameters for backup master-key derivation. These are
 * the agreed cross-platform values and MUST stay fixed — changing any value
 * produces a different master key, breaking interop and restore for existing
 * backups.
 *
 * `memoryCost` is expressed in **MiB** (matching the helper payload field
 * `memory_cost`); the Argon2id primitive consumes KiB, so callers convert.
 */
export const ARGON2ID_CONFIG: Argon2idConfig = {
    timeCost: 3,
    memoryCost: 256,
    parallelism: 1,
    outputLength: 32,
}

/**
 * Length in bytes of a backup salt (the "encryption key"). A typed key must
 * be exactly this long, so raising it locks every existing backup out of
 * typed restore unless the check also accepts the old length.
 */
export const BACKUP_SALT_LENGTH = 16

/** HKDF `info` label for the symmetric payload-encryption key (`K_enc`). */
export const HKDF_INFO_ENCRYPTION = 'backup-encryption-key'

/** HKDF `info` label for the authentication seed (`K_auth_seed`). */
export const HKDF_INFO_AUTH_SEED = 'backup-auth-seed'

/** HKDF `info` label for the item-key hashing key (`K_item`). */
export const HKDF_INFO_ITEM_KEY = 'backup-item-key'

/** DID prefix for the backup identifier: `did:pera:<base64 auth public key>`. */
export const BACKUP_ID_PREFIX = 'did:pera:'
