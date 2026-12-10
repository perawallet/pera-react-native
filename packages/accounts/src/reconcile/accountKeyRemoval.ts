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

import { removeKeyTree } from '@perawallet/wallet-core-kms'
import type {
    DeleteAuthorization,
    Optional,
} from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { KeystoreSnapshot } from '../credentials/credentialScheme'
import {
    accountKeyIds,
    heldKeyIds,
    type AccountKeyHolders,
} from '../credentials/keyAncestry'
import { AccountsStorageUnavailableError } from '../errors'
import { requirePasskeyAnchorSeedIds } from '../import-session/provisionalImportSeeds'
import type { AccountRemovalTombstone, WalletAccount } from '../models'
import {
    isAccountsStoreTrustedForDeletion,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
} from '../store'

const parentKeyIdOf = (
    keyId: string,
    keys: KeystoreSnapshot,
): Optional<string> => {
    const parent: unknown = keys.find(key => key.id === keyId)?.metadata
        ?.parentKeyId
    return typeof parent === 'string' ? parent : undefined
}

/**
 * What removing `account` deletes: the keys nothing in `remaining` holds, and
 * their parent seeds when nothing else hangs off them. Ids the keystore no
 * longer has are left out, since there is nothing to delete.
 */
export const planAccountKeyRemoval = (
    account: WalletAccount,
    remaining: AccountKeyHolders,
    keys: KeystoreSnapshot,
): AccountRemovalTombstone => {
    const held = heldKeyIds(remaining, keys)
    const isPresent = (id: string) => keys.some(key => key.id === id)
    const isDeletable = (id: string) => isPresent(id) && !held.has(id)
    const keyIds = [...new Set(accountKeyIds([account]))].filter(isDeletable)
    const seedIds = [
        ...new Set(keyIds.flatMap(keyId => parentKeyIdOf(keyId, keys) ?? [])),
    ].filter(isDeletable)
    return { accountId: account.id, keyIds, seedIds }
}

/**
 * Deletes what the tombstone names, except anything `holders` hold by now.
 * Throws before deleting anything while the accounts store cannot be trusted,
 * and on the first failed delete after that; what is left is for the next boot.
 */
export const deleteAccountKeys = async (
    tombstone: AccountRemovalTombstone,
    holders: AccountKeyHolders,
): Promise<void> => {
    if (!isAccountsStoreTrustedForDeletion()) {
        throw new AccountsStorageUnavailableError()
    }
    const keys = getKeystoreStore().state.keys
    const held = heldKeyIds(holders, keys)
    const isDeletable = (id: string) =>
        keys.some(key => key.id === id) && !held.has(id)
    for (const keyId of tombstone.keyIds.filter(isDeletable)) {
        await getProvider().key.store.remove(keyId)
    }
    // A signing key's removal drops its parent link, so seeds are read from
    // the tombstone, not from the keys deleted above.
    for (const seedId of tombstone.seedIds.filter(isDeletable)) {
        await removeKeyTree(seedId, requirePasskeyAnchorSeedIds)
    }
}

/**
 * Finishes each interrupted removal against the accounts held now and clears
 * its tombstone. Takes the gate's authorization so it can only run inside
 * `deleteVerified`'s `remove`. Every tombstone is tried; the first failure is
 * rethrown once the rest have run.
 */
export const finishAccountRemovals = async (
    _authorization: DeleteAuthorization,
    tombstones: readonly AccountRemovalTombstone[],
): Promise<void> => {
    let failure: unknown
    let isFailed = false
    for (const tombstone of tombstones) {
        try {
            await deleteAccountKeys(tombstone, useAccountsStore.getState())
            useAccountRemovalTombstoneStore
                .getState()
                .clearTombstone(tombstone.accountId)
        } catch (error) {
            if (!isFailed) failure = error
            isFailed = true
        }
    }
    if (isFailed) throw failure
}
