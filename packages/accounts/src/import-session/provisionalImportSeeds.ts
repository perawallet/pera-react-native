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

import { clearProvisionalSeed } from '@perawallet/wallet-core-kms'
import {
    getKeystoreStore,
    getProvider,
    isPasskeyCredentialType,
} from '@perawallet/wallet-extension-provider'
import { AccountsStorageUnavailableError } from '../errors'
import type { KeystoreSnapshot } from '../credentials/credentialScheme'
import { heldKeyIds, keyAncestors } from '../credentials/keyAncestry'
import {
    ACCOUNTS_STORE_NAME,
    isAccountsStoreTrustedForDeletion,
    useAccountsStore,
} from '../store'

const heldSeedIds = (keys: KeystoreSnapshot): ReadonlySet<string> =>
    heldKeyIds(
        {
            ...useAccountsStore.getState(),
            accounts: useAccountsStore
                .getState()
                .accounts.filter(account => account?.custody?.kind === 'local'),
        },
        keys,
    )

/**
 * The seeds a wallet or a preserved record still needs, for passkey
 * autofill and web approval to pick where to mint. Empty until the store is
 * trusted; it never authorizes a deletion, use `requirePasskeyAnchorSeedIds`.
 */
export const getPasskeyAnchorSeedIds = (
    keys: KeystoreSnapshot,
): ReadonlySet<string> =>
    isAccountsStoreTrustedForDeletion() ? heldSeedIds(keys) : new Set()

/** The seeds to spare when removing one; throws when the store cannot say. */
export const requirePasskeyAnchorSeedIds = (
    keys: KeystoreSnapshot,
): ReadonlySet<string> => {
    if (!isAccountsStoreTrustedForDeletion()) {
        throw new AccountsStorageUnavailableError()
    }
    return heldSeedIds(keys)
}

// Read around the store, which can hold less than what is on disk. A seed's
// child key ids start with its own, so this also finds an account whose key
// record is gone.
const isNamedByStoredAccounts = (seedId: string): boolean =>
    getProvider()
        .keyValueStorage.getItem(ACCOUNTS_STORE_NAME)
        ?.includes(seedId) === true

/** True when rollback removed the seed and a retry must save it again. */
export const discardUnclaimedImportSeed = async (
    seedId: string,
    removeKeyAndChildren: (id: string) => Promise<void>,
): Promise<boolean> => {
    if (!isAccountsStoreTrustedForDeletion()) return false
    const keys = getKeystoreStore().state.keys
    // Existing credentials can still need the seed for assertion derivation
    // or PRF. Only account ancestry authorizes new ones.
    const credentialIds = keys
        .filter(key => isPasskeyCredentialType(key.type))
        .map(key => key.id)
    const claimed =
        heldKeyIds(useAccountsStore.getState(), keys).has(seedId) ||
        keyAncestors(credentialIds, keys).has(seedId) ||
        isNamedByStoredAccounts(seedId)
    if (!claimed) await removeKeyAndChildren(seedId)
    clearProvisionalSeed(seedId)
    return !claimed
}
