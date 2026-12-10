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

import { migrationId, type MigrationId } from '@perawallet/wallet-core-shared'

/**
 * Permanent ledger key. Renaming it makes the engine believe this module has
 * never migrated and re-run every revision from zero.
 */
export const PREFLIGHT_MODULE_ID = 'com.perawallet.wallet/keystore-preflight'

/** Permanent ledger key; see {@link PREFLIGHT_MODULE_ID}. */
export const REPAIRS_MODULE_ID = 'com.perawallet.wallet/keystore-repairs'

/**
 * Upstream keystore-core's module id, a private literal inside
 * `@algorandfoundation/react-native-keystore`. The preflight gate keys on it, so
 * drift silently drops that gate; `preflightGate.spec.ts` pins it to upstream.
 */
export const UPSTREAM_KEYSTORE_MODULE_ID =
    '@algorandfoundation/react-native-keystore'

const REVISION_ID_PREFIXES = new Map<string, string>([
    [PREFLIGHT_MODULE_ID, 'keystore-preflight'],
    [UPSTREAM_KEYSTORE_MODULE_ID, 'keystore-core'],
    [REPAIRS_MODULE_ID, 'keystore-repairs'],
])

/**
 * The id a keystore revision reports under. Minted on each call because the
 * mobile test mock of the shared package has no `migrationId`.
 */
export const keystoreRevisionId = (
    module: string,
    revision: number,
): MigrationId => {
    const prefix = REVISION_ID_PREFIXES.get(module)
    if (prefix === undefined) {
        throw new Error('Unknown keystore migration module')
    }
    return migrationId(`${prefix}/${revision}`)
}
