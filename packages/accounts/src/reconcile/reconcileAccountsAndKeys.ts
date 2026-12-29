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
    readProvisionalSeeds,
    removeKeyTree,
} from '@perawallet/wallet-core-kms'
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
import {
    heldKeyIds,
    isAccountKeyMissing,
    keyAncestors,
    type AccountKeyHolders,
} from '../credentials/keyAncestry'
import { requirePasskeyAnchorSeedIds } from '../import-session/provisionalImportSeeds'
import { sweepAbandonedImportSeeds } from '../import-session/sweepAbandonedImportSeeds'
import { isKeyClaimed } from '../key-claims'
import { migrationAccountKindOf } from '../migrationAccountKind'
import type { AccountRemovalTombstone, WalletAccount } from '../models'
import {
    isAccountRemovalTombstoneStoreReadable,
    isAccountsStoreTrustedForDeletion,
    isFoundAccountDeclined,
    useAccountRecoveryStore,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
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

// Minted on use: specs that mock the shared package without `migrationId` still load this module.
const ids = {
    reconcile: () => migrationId('keystore-maintenance/reconcile'),
    foundKeys: () => migrationId('keystore-maintenance/reconcile-found-keys'),
    keylessRecords: () =>
        migrationId('keystore-maintenance/reconcile-keyless-records'),
    removals: () => migrationId('keystore-maintenance/reconcile-removals'),
}

/**
 * Compares what the accounts store says the wallet holds with what the
 * keystore holds. Pure; reads nothing it is not handed.
 */
export const classifyAccountsAndKeys = (
    input: AccountKeyHolders & {
        keys: KeystoreSnapshot
        tombstones: readonly AccountRemovalTombstone[]
        provisionalSeedIds: readonly string[]
    },
): AccountKeyClassification => {
    const { accounts, keys, tombstones, provisionalSeedIds } = input
    const held = heldKeyIds(input, keys)
    const excluded = new Set([
        ...tombstones.flatMap(({ keyIds, seedIds }) => [...keyIds, ...seedIds]),
        ...provisionalSeedIds,
    ])
    const unreferencedKeys = keys.filter(
        key =>
            !held.has(key.id) &&
            !isKeyClaimed(key.id) &&
            ![...keyAncestors([key.id], keys)].some(id => excluded.has(id)),
    )
    return {
        unreferencedKeys,
        keylessAccountIds: accounts
            .filter(account => isAccountKeyMissing(account, undefined, keys))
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
        migrationId: ids.removals(),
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
    // The gate reports its own `delete` event, a refusal or failure included.
    if (result.outcome === 'applied') {
        report(
            ids.removals(),
            { outcome: 'applied' },
            { counts: { seen: tombstones.length, changed: finished } },
        )
    }
    return finished
}

// A failure here keeps the marks, so it costs a later retry and nothing else.
const sweepAbandonedSeeds = async (): Promise<void> => {
    try {
        await sweepAbandonedImportSeeds(seedId =>
            removeKeyTree(seedId, requirePasskeyAnchorSeedIds),
        )
    } catch (error) {
        logger.warn('Abandoned seed sweep failed', { error })
    }
}

/**
 * The boot pass that makes the accounts store and the keystore agree: it
 * finishes the removals an interruption cut short, removes the seeds marked
 * provisional that nothing holds, offers the keys no account holds as found
 * wallets, and marks the accounts whose key is gone. Deletes only what a
 * removal tombstone names, through the verified-delete gate, and those marked
 * seeds. Never rejects; resolves `undefined` when it deferred or threw.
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
            !isAccountsStoreTrustedForDeletion() ||
            !isAccountRemovalTombstoneStoreReadable()
        ) {
            report(ids.reconcile(), {
                outcome: 'deferred',
                reason: 'not-hydrated',
            })
            return undefined
        }
        if (options.undecodableKeyRecordCount > 0) {
            report(ids.reconcile(), { outcome: 'deferred', reason: 'corrupt' })
            return undefined
        }

        const { tombstones } = useAccountRemovalTombstoneStore.getState()
        const finishedRemovalCount =
            tombstones.length > 0 ? await finishRemovals(tombstones) : 0
        await sweepAbandonedSeeds()

        const { accounts, preservedRecords } = useAccountsStore.getState()
        const keys = getKeystoreStore().state.keys
        const { unreferencedKeys, keylessAccountIds } = classifyAccountsAndKeys(
            {
                accounts,
                preservedRecords,
                keys,
                tombstones:
                    useAccountRemovalTombstoneStore.getState().tombstones,
                provisionalSeedIds: readProvisionalSeeds(),
            },
        )
        const foundAccounts = buildFoundAccounts({
            unreferencedKeys,
            keys,
            accounts,
            names:
                unreferencedKeys.length > 0
                    ? readFoundAccountNames(getProvider().keyValueStorage)
                    : new Map(),
        })

        const { declinedKeys } = useFoundAccountDeclinesStore.getState()
        const now = Date.now()
        // Reported in full below: a declined key is still one no account holds.
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: foundAccounts.filter(
                account => !isFoundAccountDeclined(account, declinedKeys, now),
            ),
            keylessAccountIds,
        })

        reportAccounts(ids.foundKeys(), foundAccounts)
        reportAccounts(
            ids.keylessRecords(),
            accounts.filter(({ id }) => keylessAccountIds.includes(id)),
        )
        return { foundAccounts, keylessAccountIds, finishedRemovalCount }
    } catch (error) {
        logger.error('Accounts and keystore reconciliation failed', { error })
        report(ids.reconcile(), { outcome: 'failed', reason: 'threw' })
        return undefined
    }
}
