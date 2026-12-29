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
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import {
    accountsChainAdapters,
    type KeystoreEntry,
    type RecoveredKeyRecord,
} from '../chain-adapter'
import {
    buildAccount,
    findAddressHolder,
    findPathHolder,
    isEnabledByDefault,
    seedOf,
} from '../credentials'
import { heldKeyIds, parentKeyIdOf } from '../credentials/keyAncestry'
import type { KeystoreSnapshot } from '../credentials/credentialScheme'
import type { AccountChains, LocalCustody, WalletAccount } from '../models'
import {
    backfillAccountRecords,
    useAccountRecoveryStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
} from '../store'
import type { FoundAccountNames } from './foundAccountNames'

type RecoveredKey = RecoveredKeyRecord & {
    chainId: ChainId
    key: KeystoreEntry
    /** Where the key sits in the keystore, which orders accounts the blobs never named. */
    keystoreIndex: number
}

const recoverKeys = (
    unreferencedKeys: readonly KeystoreEntry[],
    keys: KeystoreSnapshot,
): RecoveredKey[] =>
    accountsChainAdapters.list().flatMap(adapter => {
        const { recoverKeyRecord } = adapter
        if (!recoverKeyRecord) return []
        const scope = getSelectedScope(adapter.chainId)
        return unreferencedKeys.flatMap((key, keystoreIndex) => {
            try {
                const recovered = recoverKeyRecord.call(
                    adapter,
                    key,
                    keys,
                    scope,
                )
                return recovered
                    ? [
                          {
                              ...recovered,
                              chainId: adapter.chainId,
                              key,
                              keystoreIndex,
                          },
                      ]
                    : []
            } catch {
                return []
            }
        })
    })

// One HD position is one account whatever chains' keys sit at it; any other key stands alone.
const groupKeyOf = ({ custody, key }: RecoveredKey): string => {
    if (custody.kind === 'local' && custody.seed === 'bip39') {
        const { account, keyIndex } = custody.hd
        return `hd:${parentKeyIdOf(key)}:${account}:${keyIndex}`
    }
    return `key:${key.id}`
}

const groupByAccount = (
    recovered: readonly RecoveredKey[],
): RecoveredKey[][] => {
    const groups = new Map<string, RecoveredKey[]>()
    for (const record of recovered) {
        const groupKey = groupKeyOf(record)
        groups.set(groupKey, [...(groups.get(groupKey) ?? []), record])
    }
    return [...groups.values()]
}

const isHeld = (
    group: readonly RecoveredKey[],
    accounts: readonly WalletAccount[],
    keys: KeystoreSnapshot,
): boolean => {
    if (
        group.some(
            ({ chainId, entry }) =>
                findAddressHolder(
                    accounts,
                    getSelectedScope(chainId),
                    entry.address,
                ) !== undefined,
        )
    ) {
        return true
    }
    const { custody, key } = group[0]
    const walletId = parentKeyIdOf(key)
    return (
        custody.kind === 'local' &&
        custody.seed === 'bip39' &&
        walletId !== undefined &&
        findPathHolder(accounts, walletId, custody.hd, keys) !== undefined
    )
}

// An account scan saves a key for every address it probes and can leave the
// unused ones behind. While the wallet has an account to scan from, a new scan
// finds the used ones, so only a key a stored copy names is a lost account.
const isScanLeftover = (
    group: readonly RecoveredKey[],
    heldWalletIds: ReadonlySet<string>,
    names: FoundAccountNames,
): boolean => {
    const { custody, key } = group[0]
    if (custody.kind !== 'local' || custody.seed !== 'bip39') return false
    const walletId = parentKeyIdOf(key)
    return (
        walletId !== undefined &&
        heldWalletIds.has(walletId) &&
        !group.some(
            ({ entry }) =>
                entry.keyPairId !== undefined && names.has(entry.keyPairId),
        )
    )
}

const enabledChainIds = (
    group: readonly RecoveredKey[],
    chainIds: readonly ChainId[],
): ChainId[] => {
    const recovered = group.map(({ chainId }) => chainId)
    const named = recovered.filter(id => chainIds.includes(id))
    if (named.length > 0) return named
    const defaults = recovered.filter(isEnabledByDefault)
    return defaults.length > 0 ? defaults : recovered
}

/**
 * The accounts the keystore's unreferenced keys add up to, which the user is
 * offered back. Each chain rebuilds its own keys' records; keys at one HD
 * position join into one account. An address or HD position an account already
 * holds is skipped, never merged. So is an unnamed key of an HD wallet that
 * still has an account in the list.
 */
export const buildFoundAccounts = (input: {
    unreferencedKeys: readonly KeystoreEntry[]
    keys: KeystoreSnapshot
    accounts: readonly WalletAccount[]
    names: FoundAccountNames
}): WalletAccount[] => {
    const { unreferencedKeys, keys, accounts, names } = input
    const heldWalletIds = new Set(
        accounts.flatMap(account => seedOf(account, keys) ?? []),
    )
    const built = groupByAccount(recoverKeys(unreferencedKeys, keys))
        .filter(
            group =>
                !isHeld(group, accounts, keys) &&
                !isScanLeftover(group, heldWalletIds, names),
        )
        .map(group => {
            const named = group
                .map(({ entry }) => entry.keyPairId)
                .flatMap(keyPairId =>
                    keyPairId === undefined ? [] : (names.get(keyPairId) ?? []),
                )[0]
            const chainIds = enabledChainIds(group, named?.chainIds ?? [])
            const chains: AccountChains = {}
            for (const { chainId, entry } of group) {
                if (chainIds.includes(chainId)) chains[chainId] = entry
            }
            const custody: LocalCustody = group[0].custody
            return {
                account: buildAccount({
                    name: named?.name,
                    custody,
                    chainId: chainIds[0],
                    chains,
                    enabledBy: 'restore',
                }),
                position: named?.position,
                keystoreIndex: Math.min(...group.map(g => g.keystoreIndex)),
            }
        })

    return built
        .sort((a, b) => {
            if (a.position !== undefined && b.position !== undefined) {
                return (
                    a.position - b.position || a.keystoreIndex - b.keystoreIndex
                )
            }
            if (a.position !== undefined) return -1
            if (b.position !== undefined) return 1
            return a.keystoreIndex - b.keystoreIndex
        })
        .map(({ account }) => account)
}

/**
 * Adds the offered accounts whose keys are still in the keystore and still
 * unreferenced, and returns them. `AccountsStorageUnavailableError`
 * propagates, with the offer left in place.
 */
export const restoreFoundAccounts = (): WalletAccount[] => {
    const { foundAccounts, clearFoundAccounts } =
        useAccountRecoveryStore.getState()
    const { accounts, setAccounts } = useAccountsStore.getState()
    const keys = getKeystoreStore().state.keys
    const held = heldKeyIds(useAccountsStore.getState(), keys)
    const kept = foundAccounts.filter(account =>
        Object.values(account.chains).every(
            entry =>
                entry?.keyPairId !== undefined &&
                keys.some(key => key.id === entry.keyPairId) &&
                !held.has(entry.keyPairId),
        ),
    )
    if (kept.length > 0) {
        setAccounts([...accounts, ...kept])
        backfillAccountRecords()
    }
    clearFoundAccounts()
    return kept
}

/** How long "not now" keeps the found accounts from being offered, in ms. */
export const FOUND_ACCOUNTS_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Stops offering the current found accounts until `until` (epoch ms), or for
 * good when `null`. Their keys stay in the keystore; a key found later is
 * still offered.
 */
export const declineFoundAccounts = (until: Nullable<number>): void => {
    const { foundAccounts, clearFoundAccounts } =
        useAccountRecoveryStore.getState()
    const keyIds = foundAccounts.flatMap(account =>
        Object.values(account.chains).flatMap(entry =>
            entry?.keyPairId === undefined ? [] : [entry.keyPairId],
        ),
    )
    useFoundAccountDeclinesStore.getState().declineKeys(keyIds, until)
    clearFoundAccounts()
}
