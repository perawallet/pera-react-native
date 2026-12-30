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

import type { Key } from '@algorandfoundation/keystore-core'
import {
    compactKeystoreStorage,
    getKeystoreStore,
    getProvider,
    hasKeyMaterial,
    isPasskeyCredentialType,
} from '@perawallet/wallet-extension-provider'
import { logger } from '@perawallet/wallet-core-shared'
import { entropyChildIdOf, isSeedKey } from '../utils'
import {
    findPasskeyMainKey,
    generatePasskeyMainKey,
    isPasskeyMainKey,
} from './passkeyMainKey'

/** The seeds allowed to inherit the passkey main key, out of the surviving keys. */
export type GetPasskeyAnchorSeedIds = (
    keys: readonly Key[],
) => ReadonlySet<string>

/**
 * Removes a top-level key (typically a seed) and every keystore entry
 * reachable from it through `metadata.parentKeyId`. Transitive, because the
 * passkey main key parents on the BIP39 entropy child and a surviving main
 * key gets adopted by the next wallet, whose passkeys would then derive
 * from a discarded mnemonic.
 *
 * The device has exactly one main key, so this can strip it from every
 * other wallet. Nothing else would re-mint it (wallet creation is the only
 * other caller, and `repairs/0003` is ledgered one-shot), so this does, below.
 *
 * Passkey credentials that carry their own sealed material are spared:
 * every credential the native provider stores, in `k/`+`m/` on Android
 * and at a bare id on iOS (where it never reaches `liveKeys` at all), keeps
 * signing after its wallet is gone. The extension's `hd-derived-p256`
 * records hold no private key of their own and re-derive from the main
 * key, so they go with it.
 */
export const removeKeyTree = async (
    rootKeyId: string,
    getPasskeyAnchorSeedIds?: GetPasskeyAnchorSeedIds,
): Promise<void> => {
    const keyStore = getProvider().key.store
    const liveKeys = getKeystoreStore().state.keys
    const doomed = new Set<string>([rootKeyId])
    // Re-sweep until nothing new is found: the store is in no
    // particular order, so a grandchild may precede its parent.
    let grew = true
    while (grew) {
        grew = false
        for (const k of liveKeys) {
            if (doomed.has(k.id)) continue
            if (isPasskeyCredentialType(k.type) && hasKeyMaterial(k.id)) {
                continue
            }
            const parentKeyId = (k.metadata as Record<string, unknown>)
                ?.parentKeyId
            if (typeof parentKeyId === 'string' && doomed.has(parentKeyId)) {
                doomed.add(k.id)
                grew = true
            }
        }
    }

    const survivors = liveKeys.filter(k => !doomed.has(k.id))
    // Resolved before the first delete so a resolver that refuses (an accounts
    // store that did not load) leaves everything in place.
    const anchors = getPasskeyAnchorSeedIds?.(survivors) ?? new Set<string>()

    for (const id of doomed) {
        if (id === rootKeyId) continue
        await keyStore.remove(id)
    }
    await keyStore.remove(rootKeyId)
    compactKeystoreStorage()

    const lostMainKey =
        liveKeys.some(k => doomed.has(k.id) && isPasskeyMainKey(k)) &&
        !survivors.some(isPasskeyMainKey)
    if (!lostMainKey) return

    // A surviving seed may belong to an old abandoned import.
    const heir = survivors
        .filter(k => isSeedKey(k) && anchors.has(k.id))
        .map(k => k.id)
        .sort()
        .find(id => entropyChildIdOf(id, survivors))
    if (!heir) return

    try {
        if (findPasskeyMainKey()) return
        const entropyChildId = entropyChildIdOf(
            heir,
            getKeystoreStore().state.keys,
        )
        if (entropyChildId) {
            await generatePasskeyMainKey(keyStore, heir, entropyChildId)
        }
    } catch (error) {
        // The deletion itself succeeded; surfacing a re-mint failure as
        // a failed wallet removal would be the bigger lie. Passkeys
        // then fall back to the deprecated XHD-root derivation.
        logger.error('passkey main key re-mint failed', { error })
    }
}
