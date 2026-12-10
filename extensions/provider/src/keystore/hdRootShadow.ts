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
    METADATA_PREFIX,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'

// The shipped `retire-hd-root-shadow` preflight revision keeps its own copy of
// this set and of the check below: a shipped migration never changes, so the
// two are kept in step by hand.
const HD_ROOT_SHADOW_TYPES: ReadonlySet<string> = new Set([
    'hd-root-key',
    'xhd-root-key',
    'hd-seed',
    'seed',
])

/**
 * A bare-id copy of a `k/` + `m/` pair whose `k/` record is an HD root. Decided
 * from the plaintext `k/` record alone: nothing is decrypted.
 *
 * The layout migration that wrote the shadow sealed the same bytes into
 * `m/<id>` and read them back before keeping it, so a genuine shadow proves
 * byte for byte. One that does not means one copy went bad and neither can be
 * trusted over the other, so preflight declines and keeps it and adoption never
 * sees it.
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
