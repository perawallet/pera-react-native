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
    compactKeystoreStorage,
    forgetRemovedKeys,
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { KeystoreSnapshot } from '../credentials/credentialScheme'
import {
    accountKeyIds,
    heldKeyIds,
    keyAncestors,
    parentKeyIdOf,
    type AccountKeyHolders,
} from '../credentials/keyAncestry'
import {
    AccountKeyCopiesRemainError,
    AccountsStorageUnavailableError,
} from '../errors'
import { requirePasskeyAnchorSeedIds } from '../import-session/provisionalImportSeeds'
import type { AccountRemovalTombstone, WalletAccount } from '../models'
import {
    isAccountsStoreTrustedForDeletion,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
} from '../store'
import { isNamedByPreservedRecord } from '../store/preservedRecords'

// What a key's id adds to its seed's id. An id without it is a standalone key's,
// which no seed derives.
const SEED_CHILD_ID =
    /-(ed25519|quantum(-pqk1)?|acc\d+-idx\d+-dt\d+|eth-acc\d+-idx\d+)$/

const parentOfKeyId = (
    keyId: string,
    keys: KeystoreSnapshot,
): Optional<string> => parentKeyIdOf(keys.find(key => key.id === keyId))

/**
 * What removing `account` deletes: the keys nothing in `remaining` holds, and
 * their parent seeds when nothing else hangs off them. Ids the keystore no
 * longer has are named too: the pre-migration copy may still hold them.
 */
export const planAccountKeyRemoval = (
    account: WalletAccount,
    remaining: AccountKeyHolders,
    keys: KeystoreSnapshot,
): AccountRemovalTombstone => {
    const held = heldKeyIds(remaining, keys)
    const isDeletable = (id: string) => !held.has(id)
    const keyIds = [...new Set(accountKeyIds([account]))].filter(isDeletable)
    const seedIds = [
        ...new Set(keyIds.flatMap(keyId => parentOfKeyId(keyId, keys) ?? [])),
    ].filter(isDeletable)
    const belowSeedIds = keys
        .map(({ id }) => id)
        .filter(
            id =>
                !seedIds.includes(id) &&
                seedIds.some(seedId => keyAncestors([id], keys).has(seedId)),
        )
    return { accountId: account.id, keyIds, seedIds, belowSeedIds }
}

/**
 * Deletes what the tombstone names, except anything `holders` hold by now.
 * Throws before deleting anything while the accounts store cannot be trusted,
 * and on the first failed delete after that; what is left is for the next boot.
 * Copies that could not be cleaned throw too, once the live keys are gone.
 * Resolves false when it kept a seed that may derive another account's missing
 * key: the tombstone has to stay, and a later boot deletes the seed once that
 * key is back or its account is gone.
 */
export const deleteAccountKeys = async (
    tombstone: AccountRemovalTombstone,
    holders: AccountKeyHolders,
): Promise<boolean> => {
    if (!isAccountsStoreTrustedForDeletion()) {
        throw new AccountsStorageUnavailableError()
    }
    const keys = getKeystoreStore().state.keys
    const held = heldKeyIds(holders, keys)
    const isListed = (id: string) => keys.some(key => key.id === id)
    const isDeletable = (id: string) => isListed(id) && !held.has(id)
    const areCopiesForgotten = forgetRemovedKeys(
        [
            ...new Set([
                ...tombstone.keyIds,
                ...tombstone.seedIds,
                ...(tombstone.belowSeedIds ?? []),
            ]),
        ],
        {
            keyIds: accountKeyIds(holders.accounts),
            isHeld: id =>
                held.has(id) ||
                isNamedByPreservedRecord(id, holders.preservedRecords),
        },
    )
    for (const keyId of tombstone.keyIds.filter(isDeletable)) {
        await getProvider().key.store.remove(keyId)
    }
    // A listed key whose seed is gone can't sign either.
    const missingKeyIds = accountKeyIds(holders.accounts).filter(
        id =>
            SEED_CHILD_ID.test(id) &&
            !(isListed(id) && isListed(parentOfKeyId(id, keys) ?? id)),
    )
    // The seed may be the only way to derive a missing key again. A missing key
    // whose own seed is gone too counts for every seed: the same phrase may have
    // been imported again under another id.
    const mayDeriveMissingKey = (seedId: string) =>
        missingKeyIds.some(id => {
            const ownSeedId = id.replace(SEED_CHILD_ID, '')
            return ownSeedId === seedId || !isListed(ownSeedId)
        })
    // A signing key's removal drops its parent link, so seeds are read from
    // the tombstone, not from the keys deleted above.
    const seedIds = tombstone.seedIds.filter(isDeletable)
    const keptSeedIds = seedIds.filter(mayDeriveMissingKey)
    for (const seedId of seedIds) {
        if (keptSeedIds.includes(seedId)) continue
        await removeKeyTree(seedId, requirePasskeyAnchorSeedIds)
    }
    compactKeystoreStorage()
    if (!areCopiesForgotten) throw new AccountKeyCopiesRemainError()
    return keptSeedIds.length === 0
}

/**
 * Finishes each interrupted removal against the accounts held now and clears
 * its tombstone, unless a seed was kept for a missing key. Takes the gate's authorization so it can only run inside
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
            const isFinished = await deleteAccountKeys(
                tombstone,
                useAccountsStore.getState(),
            )
            if (!isFinished) continue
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
