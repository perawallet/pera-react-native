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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import type { PreservedAccountRecord, WalletAccount } from '../models'
import { isNamedByPreservedRecord } from '../store/preservedRecords'
import type { KeystoreSnapshot } from './credentialScheme'

/** The seed or root a key hangs off, when its metadata names one. */
export const parentKeyIdOf = (
    key: Optional<KeystoreSnapshot[number]>,
): Optional<string> => {
    const parent: unknown = key?.metadata?.parentKeyId
    return typeof parent === 'string' ? parent : undefined
}

/** Each of `keyIds` and every `parentKeyId` above it in `keys`. */
export const keyAncestors = (
    keyIds: readonly string[],
    keys: KeystoreSnapshot,
): ReadonlySet<string> => {
    const byId = new Map(keys.map(key => [key.id, key]))
    const referenced = new Set<string>()
    for (const keyId of keyIds) {
        let id: Optional<string> = keyId
        while (id !== undefined && !referenced.has(id)) {
            referenced.add(id)
            id = parentKeyIdOf(byId.get(id))
        }
    }
    return referenced
}

export const accountKeyIds = (accounts: readonly WalletAccount[]): string[] =>
    accounts.flatMap(account =>
        Object.values(account?.chains ?? {}).flatMap(entry =>
            typeof entry?.keyPairId === 'string' ? entry.keyPairId : [],
        ),
    )

/** What the wallet says it holds: the accounts, and the records a migration could not read. */
export type AccountKeyHolders = {
    accounts: readonly WalletAccount[]
    preservedRecords: readonly PreservedAccountRecord[]
}

/**
 * The keys that must be neither deleted nor offered as found: every key an
 * account names with its ancestors, and every key a preserved record names
 * with its ancestors.
 */
export const heldKeyIds = (
    { accounts, preservedRecords }: AccountKeyHolders,
    keys: KeystoreSnapshot,
): ReadonlySet<string> =>
    keyAncestors(
        [
            ...accountKeyIds(accounts),
            ...keys
                .filter(key =>
                    isNamedByPreservedRecord(key.id, preservedRecords),
                )
                .map(key => key.id),
        ],
        keys,
    )

/**
 * Whether the keystore lacks a key the account signs with, on `chainId` or,
 * when it is left out, on any of its chains. Never true for
 * hardware, watch or multisig. A key record that can't be decoded is not
 * listed, so its account counts as missing its key.
 */
export const isAccountKeyMissing = (
    account: WalletAccount,
    chainId?: ChainId,
    keys: KeystoreSnapshot = getKeystoreStore().state.keys,
): boolean => {
    if (account.custody.kind !== 'local') return false
    const entries = chainId
        ? [account.chains[chainId]]
        : Object.values(account.chains)
    return entries.some(entry => {
        if (entry?.keyPairId === undefined) return false
        const key = keys.find(held => held.id === entry.keyPairId)
        if (key === undefined) return true
        const parentKeyId = parentKeyIdOf(key)
        return (
            parentKeyId !== undefined &&
            !keys.some(held => held.id === parentKeyId)
        )
    })
}
