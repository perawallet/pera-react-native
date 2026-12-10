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

import { readProvisionalSeeds } from '@perawallet/wallet-core-kms'
import {
    deleteVerified,
    logger,
    migrationId,
    readValue,
    reportMigrationOutcome,
    type MigrationAccountCounts,
    type MigrationCounts,
    type MigrationId,
    type MigrationOutcomeResult,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getKeystore,
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { KeystoreEntry } from '../chain-adapter'
import type { KeystoreSnapshot } from '../credentials/credentialScheme'
import { accountKeyIds, keyAncestors } from '../credentials/keyAncestry'
import { isKeyClaimed } from '../key-claims'
import { migrationAccountKindOf } from '../migrationAccountKind'
import type {
    AccountRemovalTombstone,
    PreservedAccountRecord,
    WalletAccount,
} from '../models'
import {
    isAccountsStoreWriteBlocked,
    useAccountRecoveryStore,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    whenAccountsHydrationSettled,
} from '../store'
import { finishAccountRemovals } from './accountKeyRemoval'
import { buildFoundAccounts } from './foundAccounts'
import { readFoundAccountNames } from './foundAccountNames'

export type AccountKeyClassification = {
    /** Keys nothing in the wallet accounts for, and no removal or import in flight explains. */
    unreferencedKeys: KeystoreEntry[]
    keylessAccountIds: string[]
}

export type ReconcileAccountsAndKeysOptions = {
    /** Keystore records that could not be decoded: a key may be hiding among them. */
    undecodableKeyRecordCount: number
}

export type AccountsAndKeysReconciliation = {
    foundAccounts: WalletAccount[]
    keylessAccountIds: string[]
    finishedRemovalCount: number
}

const RECONCILE_ID = migrationId('keystore-maintenance/reconcile')
const FOUND_KEYS_ID = migrationId('keystore-maintenance/reconcile-found-keys')
const KEYLESS_RECORDS_ID = migrationId(
    'keystore-maintenance/reconcile-keyless-records',
)
const REMOVALS_ID = migrationId('keystore-maintenance/reconcile-removals')

const parentKeyIdOf = (key: KeystoreEntry): Optional<string> => {
    const parent: unknown = key.metadata?.parentKeyId
    return typeof parent === 'string' ? parent : undefined
}

const isKeyMissingFor = (
    account: WalletAccount,
    keyIds: ReadonlySet<string>,
    keys: KeystoreSnapshot,
): boolean => {
    if (account.custody.kind !== 'local') return false
    return Object.values(account.chains).some(entry => {
        if (entry?.keyPairId === undefined) return false
        const key = keys.find(held => held.id === entry.keyPairId)
        if (key === undefined) return true
        const parentKeyId = parentKeyIdOf(key)
        return parentKeyId !== undefined && !keyIds.has(parentKeyId)
    })
}

/**
 * Compares what the accounts store says the wallet holds with what the
 * keystore holds. Pure; reads nothing it is not handed.
 */
export const classifyAccountsAndKeys = (input: {
    accounts: readonly WalletAccount[]
    preservedRecords: readonly PreservedAccountRecord[]
    keys: KeystoreSnapshot
    tombstones: readonly AccountRemovalTombstone[]
    provisionalSeedIds: readonly string[]
}): AccountKeyClassification => {
    const { accounts, preservedRecords, keys, tombstones, provisionalSeedIds } =
        input
    const referenced = keyAncestors(accountKeyIds(accounts), keys)
    const excluded = new Set([
        ...tombstones.flatMap(({ keyIds, seedIds }) => [...keyIds, ...seedIds]),
        ...provisionalSeedIds,
    ])
    const isPreserved = (keyId: string) =>
        preservedRecords.some(({ raw }) =>
            raw.includes(JSON.stringify(keyId)),
        )
    const unreferencedKeys = keys.filter(
        key =>
            !referenced.has(key.id) &&
            !isPreserved(key.id) &&
            !isKeyClaimed(key.id) &&
            ![...keyAncestors([key.id], keys)].some(id => excluded.has(id)),
    )
    const keyIds = new Set(keys.map(key => key.id))
    return {
        unreferencedKeys,
        keylessAccountIds: accounts
            .filter(account => isKeyMissingFor(account, keyIds, keys))
            .map(({ id }) => id),
    }
}

const report = (
    id: MigrationId,
    result: MigrationOutcomeResult,
    extra: {
        counts?: Partial<MigrationCounts>
        accounts?: MigrationAccountCounts
    } = {},
): void => {
    reportMigrationOutcome({
        mechanism: 'keystore',
        migrationId: id,
        operation: 'run',
        ...extra,
        ...result,
    })
}

const countByKind = (
    accounts: readonly WalletAccount[],
): MigrationAccountCounts => {
    const counts: MigrationAccountCounts = {}
    for (const account of accounts) {
        const kind = migrationAccountKindOf(account)
        counts[kind] = (counts[kind] ?? 0) + 1
    }
    return counts
}

// Found and keyless accounts are reported as `applied` with `failed` set, which
// is what makes the sink record a non-fatal: they are what a lost wallet looks like.
const reportAccounts = (
    id: MigrationId,
    accounts: readonly WalletAccount[],
): void => {
    if (accounts.length === 0) return
    report(
        id,
        { outcome: 'applied' },
        {
            counts: { seen: accounts.length, failed: accounts.length },
            accounts: countByKind(accounts),
        },
    )
}

const finishRemovals = async (
    tombstones: readonly AccountRemovalTombstone[],
): Promise<number> => {
    const result = await deleteVerified({
        mechanism: 'keystore',
        migrationId: REMOVALS_ID,
        // Keys of an account the user removed are discarded secrets, so there
        // is nothing to prove (docs/MIGRATIONS.md "What counts as proof").
        secrets: readValue([]),
        remove: authorization =>
            finishAccountRemovals(authorization, tombstones),
    })
    const remainingIds = new Set(
        useAccountRemovalTombstoneStore
            .getState()
            .tombstones.map(({ accountId }) => accountId),
    )
    const finished = tombstones.filter(
        ({ accountId }) => !remainingIds.has(accountId),
    ).length
    switch (result.outcome) {
        case 'applied': {
            report(
                REMOVALS_ID,
                { outcome: 'applied' },
                { counts: { seen: tombstones.length, changed: finished } },
            )
            break
        }
        case 'failed': {
            report(REMOVALS_ID, result)
            break
        }
        case 'refused': {
            report(REMOVALS_ID, result)
            break
        }
        case 'skipped': {
            break
        }
    }
    return finished
}

/**
 * The boot pass that makes the accounts store and the keystore agree: it
 * finishes the removals an interruption cut short, offers the keys no account
 * holds as found wallets, and marks the accounts whose key is gone. Deletes
 * only what a removal tombstone names, and only through the verified-delete
 * gate. Never rejects; resolves `undefined` when it deferred or threw.
 */
export const reconcileAccountsAndKeys = async (
    options: ReconcileAccountsAndKeysOptions,
): Promise<Optional<AccountsAndKeysReconciliation>> => {
    try {
        await whenAccountsHydrationSettled()
        await getKeystore().ready

        // A store or keystore that could not be read in full would make keys
        // and records look absent when they are only unread.
        if (
            !useAccountsStore.persist.hasHydrated() ||
            isAccountsStoreWriteBlocked()
        ) {
            report(RECONCILE_ID, { outcome: 'deferred', reason: 'not-hydrated' })
            return undefined
        }
        if (options.undecodableKeyRecordCount > 0) {
            report(RECONCILE_ID, { outcome: 'deferred', reason: 'corrupt' })
            return undefined
        }

        const { tombstones } = useAccountRemovalTombstoneStore.getState()
        const finishedRemovalCount =
            tombstones.length > 0 ? await finishRemovals(tombstones) : 0

        const { accounts, preservedRecords } = useAccountsStore.getState()
        const keys = getKeystoreStore().state.keys
        const { unreferencedKeys, keylessAccountIds } = classifyAccountsAndKeys(
            {
                accounts,
                preservedRecords,
                keys,
                tombstones: useAccountRemovalTombstoneStore.getState()
                    .tombstones,
                provisionalSeedIds: readProvisionalSeeds(),
            },
        )
        const foundAccounts = buildFoundAccounts({
            unreferencedKeys,
            keys,
            accounts,
            names: readFoundAccountNames(getProvider().keyValueStorage),
        })

        useAccountRecoveryStore
            .getState()
            .setReconciliation({ foundAccounts, keylessAccountIds })

        reportAccounts(FOUND_KEYS_ID, foundAccounts)
        reportAccounts(
            KEYLESS_RECORDS_ID,
            accounts.filter(({ id }) => keylessAccountIds.includes(id)),
        )
        return { foundAccounts, keylessAccountIds, finishedRemovalCount }
    } catch (error) {
        logger.error('Accounts and keystore reconciliation failed', { error })
        report(RECONCILE_ID, { outcome: 'failed', reason: 'threw' })
        return undefined
    }
}
