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

import { isAccountsStoreTrustedForDeletion } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { logger, type Nullable, toError } from '@perawallet/wallet-core-shared'
import { config } from '@perawallet/wallet-core-config'
import {
    openDatabaseSession,
    type DatabaseSession,
} from '@perawallet/wallet-core-database'
import {
    withBackupAuthSecretKey,
    withBackupEncryptionKey,
    withBackupItemKey,
    hasBackupCredentials,
    deleteBackupKeys,
} from '../credentials/keyStorage'
import {
    areKeysDeletedFromBackup,
    createEmptySyncState,
    isAddressBackedUp,
    isContactBackedUp,
    isPasskeyBackedUp,
    type BackupItemKey,
    type BackupItemKind,
    type SyncState,
} from '../models'
import {
    accountAddressesOf,
    keylessBackupKindsOf,
} from './serializeAccountItems'
import { buildBackupWebSocketToken } from '../crypto/buildBackupWebSocketToken'
import { withItemKeyHasher } from '../crypto/itemKeyHash'
import {
    deleteContactFromBackup,
    deleteFromBackup,
    deletePasskeyFromBackup,
    importContactFromBackup,
    importFromBackup,
    importPasskeyFromBackup,
    keepAccountInBackup,
    keepContactInBackup,
    keepPasskeyInBackup,
    markAccountForBackup,
    markContactForBackup,
    markPasskeyForBackup,
    reviewActionDeps,
    type BackupDeleteResult,
} from './reviewActions'
import { accountFingerprint } from './accountFingerprint'
import { withGoneTombstones } from './buildLocalItems'
import { contactsFingerprint } from './contactsFingerprint'
import { canonicalJson } from './canonicalize'
import { mergeSyncState } from './mergeSyncState'
import { syncBackup } from './syncBackup'
import { pullBackupDeltas } from './pullBackupDeltas'
import { fetchManifestOrNull } from './rebuildFromManifest'
import { discoverOwedChains } from './discoverOwedChains'
import { serializeAccountForBackup } from './serializeAccountForBackup'
import { createBackupSyncStatePort } from './backupSyncStatePort'
import { backupBusyItemKey, type BackupReviewItemKind } from './busyItems'
import {
    BackupWebSocketClient,
    type BackupSocketFactory,
    type BackupWebSocketEvent,
} from './webSocketClient'
import { isBackupDeletedError } from '../api/backupDeleted'
import { BackupPushIncompleteError, BackupSyncAbortedError } from './types'
import type {
    BackupActionOutcome,
    BackupBackUpOutcome,
    BackupSyncSources,
    BackupSyncStatePort,
    ContactImportFn,
    ContactImportSummary,
    ImportSummary,
    PasskeyImportSummary,
    SyncEngineDeps,
    SeedSecretsCache,
    SerializeHdResolver,
    SerializeMnemonicResolver,
    SerializePrivateKeyResolver,
} from './types'

const PERIODIC_SYNC_MS = 5 * 60 * 1000
const LOCAL_CHANGE_DEBOUNCE_MS = 2000

const isBackupDeletedFailure = (error: unknown): boolean =>
    isBackupDeletedError(error) ||
    (error instanceof BackupPushIncompleteError &&
        isBackupDeletedError(error.cause))

export type BackupSyncManagerDeps = {
    /** The chain whose account entries the backup carries; its items record none. */
    chainId: ChainId
    importAccounts: SyncEngineDeps['importAccounts']
    importContacts: ContactImportFn
    /** Hook-bound 25-word phrase resolver, injected from RootComponent. */
    resolveMnemonic: SerializeMnemonicResolver
    /** Hook-bound HD seed/derived resolver, injected from RootComponent. */
    resolveHd: SerializeHdResolver
    /** Hook-bound private-key reader, injected from RootComponent. Absent => a
     *  private-key account is skipped, like any account whose resolver is missing. */
    resolvePrivateKey?: SerializePrivateKeyResolver
    /** App-lock state from the app layer; nothing syncs or pulls while it holds. */
    isLocked: () => boolean
    listPasskeys: SyncEngineDeps['listPasskeys']
    importPasskeys: SyncEngineDeps['importPasskeys']
    /** Fires on any keystore write that could touch a passkey; the manager
     *  doesn't distinguish a passkey change from a false alarm here — the
     *  caller does that cheaply, since deciding here would mean deriving
     *  first via `listPasskeys`, which is the expensive part. */
    subscribePasskeyChanges: (onChange: () => void) => () => void
    socketFactory?: BackupSocketFactory
    /** Called after the server deletes the backup and local state is wiped, so
     *  the app can inform the user. */
    onBackupDeleted?: () => void
    /** Accounts, contacts and deployment; `createBackupSyncStoreSources()` in the app. */
    sources: BackupSyncSources
    /** Defaults to the backup package's own stores; overridable for tests. */
    state?: BackupSyncStatePort
}

export class BackupSyncManager {
    private running = false
    private inFlight: Nullable<Promise<unknown>> = null
    private isPullQueued = false
    private isSyncQueued = false
    private readonly pendingActions = new Map<
        string,
        { itemKey: string; promise: Promise<unknown> }
    >()
    private periodic: Nullable<ReturnType<typeof setInterval>> = null
    private socket: Nullable<BackupWebSocketClient> = null
    private unwatchAccounts: Nullable<() => void> = null
    private unwatchContacts: Nullable<() => void> = null
    private unwatchPasskeys: Nullable<() => void> = null
    private unwatchSettings: Nullable<() => void> = null
    private localChangeTimer: Nullable<ReturnType<typeof setTimeout>> = null
    private stopEpoch = 0
    /** Edits made while a run was in flight. That run read the state before
     *  them and commits its own, so they are applied again on top of it. */
    private pendingLocalEdits: ((state: SyncState) => SyncState)[] = []
    /** The stored state the run in flight started from, or that an edit made
     *  here since left. Anything else in the store is another page's write. */
    private runBase: Nullable<SyncState> = null
    /** What the run in flight has imported so far; a stop keeps it. */
    private imported: SyncState['items'] = {}
    /** Over once this or another extension page has wiped the wallet. */
    private session: DatabaseSession = openDatabaseSession()
    private accountsFingerprint = ''
    private contactsFingerprint = ''
    private settingsFingerprint = ''
    private readonly state: BackupSyncStatePort

    constructor(private readonly deps: BackupSyncManagerDeps) {
        this.state = deps.state ?? createBackupSyncStatePort()
    }

    isSyncing(): boolean {
        return this.inFlight !== null
    }

    private hold<T>(work: () => Promise<T>): Promise<T> {
        this.state.setIsSyncing(true)
        this.startFromSyncState()
        this.imported = {}
        this.session = openDatabaseSession()
        const run = (async () => {
            try {
                return await work()
            } finally {
                this.inFlight = null
                this.pendingLocalEdits = []
                this.state.setIsSyncing(false)
                this.runQueued()
            }
        })()
        this.inFlight = run
        return run
    }

    private startFromSyncState(): Nullable<SyncState> {
        this.runBase = this.state.getSyncState()
        return this.runBase
    }

    /** Keeps what a stopped run had imported, or the next sync would take it
     *  for new local edits and push it over a later change from another device.
     *  The cursor stays, so the rest is read again. */
    private commitStopped(backupId: string, stamped?: SyncState): void {
        if (!stamped && Object.keys(this.imported).length === 0) return
        // One write: a second one would let a stamped edit win over the import.
        const base = stamped ?? this.runBase ?? createEmptySyncState(backupId)
        this.commitSyncState(
            { ...base, items: { ...base.items, ...this.imported } },
            backupId,
        )
    }

    /** Drops a run's result once its backup was turned off or replaced, or the
     *  wallet was wiped. */
    private commitSyncState(next: SyncState, backupId: string): void {
        if (this.state.getBackupId() !== backupId || !this.session.isOpen())
            return
        const edits = this.pendingLocalEdits
        this.pendingLocalEdits = []
        const merged = mergeSyncState({
            base: this.runBase,
            stored: this.state.getSyncState(),
            next,
        })
        if (merged === null) return
        this.state.setSyncState(
            edits.reduce((state, edit) => edit(state), merged),
        )
    }

    /** A state left over from another backup can hold this one's items too. Those
     *  keep the user's holds and deletes; the rest would read as backed up. */
    private async salvageSyncState(
        stored: SyncState,
        ctx: { backupId: string; deviceId: string },
    ): Promise<SyncState> {
        const manifest = await fetchManifestOrNull(ctx)
        const held = manifest?.items ?? {}
        return {
            ...createEmptySyncState(ctx.backupId),
            items: Object.fromEntries(
                Object.entries(stored.items).filter(([key]) =>
                    Object.hasOwn(held, key),
                ),
            ),
        }
    }

    /** Lands now rather than waiting out a long sync, which made a removal
     *  look like it did nothing; re-applied over whatever that sync commits. */
    private applyLocalEdit(edit: (state: SyncState) => SyncState): boolean {
        if (this.deps.isLocked()) return false
        const ctx = this.context()
        if (!ctx) return false
        const current = this.state.getSyncState()
        this.state.setSyncState(
            edit(current ?? createEmptySyncState(ctx.backupId)),
        )
        if (this.inFlight) {
            this.pendingLocalEdits.push(edit)
            if (current === this.runBase) this.startFromSyncState()
        }
        return true
    }

    /** A full sync pulls too, so it supersedes a queued pull. */
    private runQueued(): void {
        if (!this.running) return
        if (this.isSyncQueued) {
            this.isSyncQueued = false
            this.isPullQueued = false
            void this.syncNow()
        } else if (this.isPullQueued) {
            this.isPullQueued = false
            void this.runPull()
        }
    }

    private async waitUntilIdle(): Promise<void> {
        while (this.inFlight) {
            await this.inFlight.catch(() => undefined)
        }
    }

    /** The checks and the claim share one continuation, or every waiter sees the
     *  same free slot. Null when a stop or the app lock landed while waiting:
     *  a queued action must not outlive the one or read keys under the other. */
    private async holdWhenIdle<T>(
        work: () => Promise<T>,
    ): Promise<Nullable<T>> {
        const epoch = this.stopEpoch
        while (this.inFlight) {
            await this.inFlight.catch(() => undefined)
        }
        if (this.wasInterrupted(epoch)) return null
        return this.hold(work)
    }

    private wasInterrupted(epoch: number): boolean {
        return this.stopEpoch !== epoch || this.deps.isLocked()
    }

    private context(): Nullable<{
        backupId: string
        deviceId: string
    }> {
        const deployment = this.deps.sources.getDeployment()
        const backupId = this.state.getBackupId()
        const deviceId = this.state.getDeviceId(deployment)
        if (!backupId || !deviceId) return null
        return { backupId, deviceId }
    }

    private async withEngineDeps<T>(
        ctx: { backupId: string; deviceId: string },
        run: (deps: SyncEngineDeps, state: SyncState) => Promise<T>,
    ): Promise<Nullable<T>> {
        const epoch = this.stopEpoch
        const seedSecrets: SeedSecretsCache = new Map()
        // Nested, not sequenced: each scope zeroes its key material on exit,
        // and the hasher's copy of K_item outlives the keystore's buffer.
        return withBackupEncryptionKey(encryptionKey =>
            withBackupItemKey(itemKey =>
                withItemKeyHasher(itemKey, async hashAddress => {
                    const deps: SyncEngineDeps = {
                        backupId: ctx.backupId,
                        deviceId: ctx.deviceId,
                        encryptionKey,
                        hashAddress,
                        isAborted: () =>
                            this.stopEpoch !== epoch || this.deps.isLocked(),
                        listAccounts: () => this.deps.sources.listAccounts(),
                        serializeAccount: account =>
                            serializeAccountForBackup(account, {
                                chainId: this.deps.chainId,
                                updatedAt: Date.now(),
                                hashAddress,
                                resolveMnemonic: this.deps.resolveMnemonic,
                                resolveHd: this.deps.resolveHd,
                                resolvePrivateKey: this.deps.resolvePrivateKey,
                                seedSecrets,
                            }),
                        importAccounts: this.deps.importAccounts,
                        listContacts: () => this.deps.sources.listContacts(),
                        importContacts: this.deps.importContacts,
                        listPasskeys: this.deps.listPasskeys,
                        importPasskeys: this.deps.importPasskeys,
                        getSettings: () => this.deps.sources.getSettings(),
                        importSettings: settings =>
                            this.deps.sources.importSettings(settings),
                        onImported: items => {
                            this.imported = { ...this.imported, ...items }
                        },
                    }
                    const stored =
                        this.startFromSyncState() ??
                        createEmptySyncState(ctx.backupId)
                    return run(
                        deps,
                        stored.backupId === ctx.backupId
                            ? stored
                            : await this.salvageSyncState(stored, ctx),
                    )
                }),
            ),
        )
    }

    /** Every address of the local account holding `address`. Its record
     *  answers to any of them, but a legacy item only to its own, and until
     *  the first record lands a legacy item is all the backup has. */
    private addressesOf(address: string): string[] {
        const holder = this.deps.sources
            .listAccounts()
            .find(account => accountAddressesOf(account).includes(address))
        return holder ? accountAddressesOf(holder) : [address]
    }

    /** Publishes the item as busy until the action settles, and hands a
     *  repeat of the same action on the same item the run already queued. */
    private trackAction<T>(
        kind: BackupReviewItemKind,
        id: string,
        action: 'backUp' | 'add' | 'delete',
        run: () => Promise<T>,
    ): Promise<T> {
        const itemKey = backupBusyItemKey(kind, id)
        const actionKey = `${itemKey}|${action}`
        const pending = this.pendingActions.get(actionKey)
        if (pending) return pending.promise as Promise<T>
        const promise = run().finally(() => {
            this.pendingActions.delete(actionKey)
            this.publishBusyItems()
        })
        this.pendingActions.set(actionKey, { itemKey, promise })
        this.publishBusyItems()
        return promise
    }

    private publishBusyItems(): void {
        const items = new Set(
            [...this.pendingActions.values()].map(entry => entry.itemKey),
        )
        this.state.setBusyItems([...items])
    }

    /** Runs one exclusive mutation of the sync state, so a review action and a
     *  background sync can't both write the whole state and lose the other's
     *  edit. Waits out a running sync rather than refusing: a large backup's
     *  first sync can run for a while, and a tap during it is not a failure. */
    private async withExclusiveState(
        run: (state: SyncState, deps: SyncEngineDeps) => Promise<SyncState>,
    ): Promise<boolean> {
        const done = await this.holdWhenIdle(async () => {
            const ctx = this.context()
            if (!ctx) return false
            const next = await this.withEngineDeps(ctx, (deps, state) =>
                run(state, deps),
            ).catch((error: unknown) => {
                if (error instanceof BackupSyncAbortedError) return null
                throw error
            })
            if (!next) return false
            this.commitSyncState(next, ctx.backupId)
            return true
        })
        return done ?? false
    }

    /** A sync that timers or the socket started while this one staged would
     *  make `syncNow` return early, before the staged item is pushed. */
    private async syncWhenIdle(): Promise<void> {
        await this.holdWhenIdle(async () => {
            const ctx = this.context()
            if (ctx) await this.runSync(ctx)
        })
    }

    /** `syncNow` swallows transport failures, and a push the server rejects on
     *  version leaves knownVer at 0 inside a run that otherwise succeeded — so
     *  the state, not "it returned", says whether the account landed. */
    backUpAccount(address: string): Promise<BackupBackUpOutcome> {
        return this.trackAction('account', address, 'backUp', async () => {
            const epoch = this.stopEpoch
            const addresses = this.addressesOf(address)
            const staged = await this.withExclusiveState(async state =>
                addresses.reduce(markAccountForBackup, state),
            )
            if (!staged) return 'refused'
            await this.syncWhenIdle()
            const synced = this.state.getSyncState()
            if (addresses.every(each => isAddressBackedUp(synced, each))) {
                return 'settled'
            }
            return this.wasInterrupted(epoch) ? 'deferred' : 'failed'
        })
    }

    addAccountFromBackup(address: string): Promise<Nullable<ImportSummary>> {
        return this.trackAction('account', address, 'add', async () => {
            let summary: Nullable<ImportSummary> = null
            const done = await this.withExclusiveState(async (state, deps) => {
                const result = await importFromBackup({
                    state,
                    address,
                    deps: reviewActionDeps(deps),
                })
                summary = result.summary
                return result.state
            })
            return done ? summary : null
        })
    }

    /** A failed delete is a queued retry rather than a throw, so the state —
     *  not "it returned" — says the keys are gone, and only the delete knows
     *  which keys those were. */
    private async runDelete(
        run: (
            state: SyncState,
            deps: SyncEngineDeps,
        ) => Promise<Nullable<BackupDeleteResult>>,
    ): Promise<BackupActionOutcome> {
        const outcome = { keys: [] as BackupItemKey[], isRefused: false }
        const staged = await this.withExclusiveState(async (state, deps) => {
            const accounts = isAccountsStoreTrustedForDeletion()
                ? this.deps.sources.listAccounts()
                : null
            const result = await run(state, deps)
            if (!result) {
                outcome.isRefused = true
                return state
            }
            outcome.keys = result.keys
            return accounts
                ? withGoneTombstones(result.state, {
                      items: [],
                      skippedAccounts: accounts,
                  })
                : result.state
        })
        if (!staged || outcome.isRefused) return 'refused'
        return areKeysDeletedFromBackup(this.state.getSyncState(), outcome.keys)
            ? 'settled'
            : 'queued'
    }

    /** `accountId` names the local account being removed, since another one
     *  can hold the same address. Without one the backup's copy goes whole:
     *  review only offers that for an account that is not on this device. */
    deleteAccountFromBackup(
        address: string,
        {
            accountId,
            reviewedKind,
        }: {
            /** The account being removed, as two can share an address. */
            accountId?: string
            /** The kind on the review row being deleted. */
            reviewedKind?: Nullable<BackupItemKind>
        } = {},
    ): Promise<BackupActionOutcome> {
        const find = () =>
            this.deps.sources.listAccounts().find(({ id }) => id === accountId)
        const requested = find()
        const wasKeyless =
            requested !== undefined && keylessBackupKindsOf(requested) !== null
        return this.trackAction('account', address, 'delete', () =>
            this.runDelete(async (state, deps) => {
                // Read here: the delete waited behind a sync, which can remove
                // the account, bring in its key under the same id, or add one
                // at an address review offered as held by none.
                const account = find()
                const ownKinds = account && keylessBackupKindsOf(account)
                const isHeld = this.deps.sources
                    .listAccounts()
                    .some(each => accountAddressesOf(each).includes(address))
                if (accountId === undefined ? isHeld : !account) return null
                if (wasKeyless && ownKinds === null) return null
                // One address at a time, so the seed outlives every sibling
                // that still derives from it and goes with the last.
                let current = state
                const keys: BackupItemKey[] = []
                let isRefused = false
                for (const each of account
                    ? accountAddressesOf(account)
                    : [address]) {
                    const result = await deleteFromBackup({
                        state: current,
                        address: each,
                        ownKinds,
                        reviewedKind,
                        deps: reviewActionDeps(deps),
                    })
                    if (!result) {
                        isRefused = true
                        continue
                    }
                    current = result.state
                    keys.push(...result.keys)
                }
                return isRefused && keys.length === 0
                    ? null
                    : { state: current, keys }
            }),
        )
    }

    /** Leaves the backup's copy in place, so the address returns to the review
     *  screen under "available from backup". */
    async keepAccountInBackup(address: string): Promise<boolean> {
        const addresses = this.addressesOf(address)
        return this.applyLocalEdit(state =>
            addresses.reduce(keepAccountInBackup, state),
        )
    }

    backUpContact(id: string): Promise<BackupBackUpOutcome> {
        return this.trackAction('contact', id, 'backUp', async () => {
            const epoch = this.stopEpoch
            const staged = await this.withExclusiveState(async state =>
                markContactForBackup(state, id),
            )
            if (!staged) return 'refused'
            await this.syncWhenIdle()
            if (isContactBackedUp(this.state.getSyncState(), id)) {
                return 'settled'
            }
            return this.wasInterrupted(epoch) ? 'deferred' : 'failed'
        })
    }

    addContactFromBackup(id: string): Promise<Nullable<ContactImportSummary>> {
        return this.trackAction('contact', id, 'add', async () => {
            let summary: Nullable<ContactImportSummary> = null
            const done = await this.withExclusiveState(async (state, deps) => {
                const result = await importContactFromBackup({
                    state,
                    id,
                    deps: reviewActionDeps(deps),
                })
                summary = result.summary
                return result.state
            })
            return done ? summary : null
        })
    }

    deleteContactFromBackup(id: string): Promise<BackupActionOutcome> {
        return this.trackAction('contact', id, 'delete', () =>
            this.runDelete((state, deps) =>
                deleteContactFromBackup({
                    state,
                    id,
                    deps: reviewActionDeps(deps),
                }),
            ),
        )
    }

    /** Leaves the backup's copy in place, so the contact returns to the review
     *  screen under "available from backup". */
    async keepContactInBackup(id: string, name: string): Promise<boolean> {
        return this.applyLocalEdit(state =>
            keepContactInBackup(state, id, name),
        )
    }

    backUpPasskey(credentialId: string): Promise<BackupBackUpOutcome> {
        return this.trackAction('passkey', credentialId, 'backUp', async () => {
            const epoch = this.stopEpoch
            const staged = await this.withExclusiveState(async state =>
                markPasskeyForBackup(state, credentialId),
            )
            if (!staged) return 'refused'
            await this.syncWhenIdle()
            if (isPasskeyBackedUp(this.state.getSyncState(), credentialId)) {
                return 'settled'
            }
            return this.wasInterrupted(epoch) ? 'deferred' : 'failed'
        })
    }

    addPasskeyFromBackup(
        credentialId: string,
    ): Promise<Nullable<PasskeyImportSummary>> {
        return this.trackAction('passkey', credentialId, 'add', async () => {
            let summary: Nullable<PasskeyImportSummary> = null
            const done = await this.withExclusiveState(async (state, deps) => {
                const result = await importPasskeyFromBackup({
                    state,
                    credentialId,
                    deps: reviewActionDeps(deps),
                })
                summary = result.summary
                return result.state
            })
            return done ? summary : null
        })
    }

    deletePasskeyFromBackup(
        credentialId: string,
    ): Promise<BackupActionOutcome> {
        return this.trackAction('passkey', credentialId, 'delete', () =>
            this.runDelete((state, deps) =>
                deletePasskeyFromBackup({
                    state,
                    credentialId,
                    deps: reviewActionDeps(deps),
                }),
            ),
        )
    }

    /** Leaves the backup's copy in place, so the credential returns to the
     *  review screen under "available from backup". */
    async keepPasskeyInBackup(
        credentialId: string,
        label: string,
    ): Promise<boolean> {
        return this.applyLocalEdit(state =>
            keepPasskeyInBackup(state, credentialId, label),
        )
    }

    private watchLocalStores(): void {
        const { sources } = this.deps
        this.accountsFingerprint = accountFingerprint(sources.listAccounts())
        this.unwatchAccounts = sources.subscribeAccounts(accounts => {
            const next = accountFingerprint(accounts)
            if (next === this.accountsFingerprint) return
            this.accountsFingerprint = next
            this.scheduleLocalSync()
        })

        this.contactsFingerprint = contactsFingerprint(sources.listContacts())
        this.unwatchContacts = sources.subscribeContacts(contacts => {
            const next = contactsFingerprint(contacts)
            if (next === this.contactsFingerprint) return
            this.contactsFingerprint = next
            this.scheduleLocalSync()
        })

        // The settings stores also hold state that is not synced (theme,
        // preferences), so every write fires this; the fingerprint drops those.
        this.settingsFingerprint = canonicalJson(sources.getSettings())
        this.unwatchSettings = sources.subscribeSettings(() => {
            const next = canonicalJson(sources.getSettings())
            if (next === this.settingsFingerprint) return
            this.settingsFingerprint = next
            this.scheduleLocalSync()
        })

        // A credential minted by the OS provider extension is written outside
        // the JS process and fires nothing here; the periodic and foreground
        // syncs are what pick those up. The cheap filtering that keeps a
        // caller's unrelated keystore write from reaching this at all lives
        // with `subscribePasskeyChanges`'s injector, not here — this is
        // already told only about changes worth a sync.
        this.unwatchPasskeys = this.deps.subscribePasskeyChanges(() => {
            this.scheduleLocalSync()
        })
    }

    /** Debounced so a batch import lands as one sync. Re-arms rather than
     *  dropping when a sync is already running: syncBackup snapshots the
     *  accounts and contacts at its start, so an in-flight run cannot see this
     *  change. */
    private scheduleLocalSync(): void {
        if (this.localChangeTimer != null) clearTimeout(this.localChangeTimer)
        this.localChangeTimer = setTimeout(() => {
            this.localChangeTimer = null
            if (!this.running) return
            if (this.isSyncing()) {
                this.scheduleLocalSync()
                return
            }
            void this.syncNow()
        }, LOCAL_CHANGE_DEBOUNCE_MS)
    }

    async start(): Promise<void> {
        if (this.running) return
        // No credentials = nothing to sync. This also covers the post-delete
        // state: a server-deleted backup wipes the on-device keys, so start()
        // becomes a no-op until the user sets up a fresh backup.
        if (!hasBackupCredentials()) {
            logger.warn(
                'BackupSyncManager: start skipped, no backup credentials',
            )
            return
        }
        this.running = true
        // Defensive: never leak a prior interval/socket if start races a stop.
        if (this.periodic != null) clearInterval(this.periodic)
        this.socket?.disconnect()
        this.unwatchAccounts?.()
        this.unwatchContacts?.()
        this.unwatchPasskeys?.()
        this.unwatchSettings?.()
        this.watchLocalStores()
        const epoch = this.stopEpoch
        // A run the preceding stop() cut off can still hold the slot; skipping
        // here would leave anything it staged for the periodic tick.
        if (this.isSyncing()) {
            this.isSyncQueued = true
        } else {
            await this.syncNow()
        }
        // Stale once a stop() lands during that await, even if a newer start()
        // followed: installing here too would leak a socket and an interval.
        if (this.stopEpoch !== epoch) return
        this.connectSocket()
        this.periodic = setInterval(() => {
            if (!this.running) return
            void this.syncNow()
        }, PERIODIC_SYNC_MS)
    }

    stop(): void {
        this.running = false
        this.stopEpoch += 1
        this.isPullQueued = false
        this.isSyncQueued = false
        if (this.periodic != null) {
            clearInterval(this.periodic)
            this.periodic = null
        }
        if (this.localChangeTimer != null) {
            clearTimeout(this.localChangeTimer)
            this.localChangeTimer = null
        }
        this.unwatchAccounts?.()
        this.unwatchAccounts = null
        this.unwatchContacts?.()
        this.unwatchContacts = null
        this.unwatchPasskeys?.()
        this.unwatchPasskeys = null
        this.unwatchSettings?.()
        this.unwatchSettings = null
        this.socket?.disconnect()
        this.socket = null
    }

    /** Stops and waits out the run under way, whose last request still holds
     *  the server's write lock. The resume restarts only a manager that was
     *  running and nothing has stopped since, so it never overrides the lifecycle. */
    async suspend(): Promise<() => Promise<void>> {
        const wasRunning = this.running
        this.stop()
        const epoch = this.stopEpoch
        await this.waitUntilIdle()
        return async () => {
            if (!wasRunning || this.running || this.stopEpoch !== epoch) return
            await this.start()
        }
    }

    /** The server deleted the backup: stop syncing and wipe all on-device backup
     *  state (config, sync state, and keys) so it returns to "not set up". No
     *  remote call is made — the backup is already gone server-side. */
    private async clearLocalBackup(): Promise<void> {
        this.stop()
        this.state.reset()
        try {
            await deleteBackupKeys()
        } catch (error) {
            logger.warn('BackupSyncManager: failed to delete backup keys', {
                error: toError(error).message,
            })
        }
    }

    /** A sync and a pull both land here. The id guard makes
     *  the second report of one deletion a no-op, and keeps a late answer about
     *  an old backup from wiping a newer one set up meanwhile. */
    private async handleBackupDeleted(
        backupId: Nullable<string>,
    ): Promise<void> {
        if (backupId === null || this.state.getBackupId() !== backupId) return
        logger.warn(
            'BackupSyncManager: backup deleted on the server, clearing local backup',
        )
        await this.clearLocalBackup()
        this.deps.onBackupDeleted?.()
    }

    async syncNow(): Promise<void> {
        if (this.isSyncing() || this.deps.isLocked()) return
        const ctx = this.context()
        if (!ctx) {
            logger.warn('BackupSyncManager: sync skipped, no backup context')
            return
        }
        await this.hold(() => this.runSync(ctx))
    }

    private async runSync(ctx: {
        backupId: string
        deviceId: string
    }): Promise<void> {
        const epoch = this.stopEpoch
        await this.pullAndPush(ctx)
        await discoverOwedChains(this.deps.sources, () =>
            this.wasInterrupted(epoch),
        )
    }

    private async pullAndPush(ctx: {
        backupId: string
        deviceId: string
    }): Promise<void> {
        const stamped: { state?: SyncState } = {}
        try {
            const next = await this.withEngineDeps(ctx, (deps, state) =>
                syncBackup(
                    {
                        ...deps,
                        onEditsStamped: edited => {
                            stamped.state = edited
                        },
                    },
                    state,
                ),
            )
            if (next) {
                this.commitSyncState(next, ctx.backupId)
            } else {
                logger.warn(
                    'BackupSyncManager: sync produced no state, encryption key unavailable',
                )
            }
        } catch (error) {
            // A stop mid-run is deliberate, not a failed sync.
            if (error instanceof BackupSyncAbortedError) {
                this.commitStopped(ctx.backupId, stamped.state)
                return
            }
            if (isBackupDeletedFailure(error)) {
                await this.handleBackupDeleted(ctx.backupId)
                return
            }
            logger.warn('BackupSyncManager: sync failed', {
                error: toError(error).message,
            })
            // Seed an empty state when the first-ever sync is the one that
            // failed, so the overview reports FAILED instead of falling back
            // to the never-synced badge.
            const s =
                error instanceof BackupPushIncompleteError
                    ? error.state
                    : (stamped.state ??
                      this.state.getSyncState() ??
                      createEmptySyncState(ctx.backupId))
            this.commitSyncState(
                { ...s, lastSyncResult: 'FAILED' },
                ctx.backupId,
            )
        }
    }

    private async runPull(): Promise<void> {
        if (this.deps.isLocked()) return
        // The running sync may have fetched its deltas before this change
        // landed; dropping the pull would leave it for the periodic tick.
        if (this.isSyncing()) {
            this.isPullQueued = true
            return
        }
        const ctx = this.context()
        if (!ctx) return
        await this.hold(async () => {
            try {
                const next = await this.withEngineDeps(ctx, (deps, state) =>
                    pullBackupDeltas(deps, state),
                )
                if (next) this.commitSyncState(next, ctx.backupId)
            } catch (error) {
                if (error instanceof BackupSyncAbortedError) {
                    this.commitStopped(ctx.backupId)
                    return
                }
                if (isBackupDeletedFailure(error)) {
                    await this.handleBackupDeleted(ctx.backupId)
                    return
                }
                logger.warn('BackupSyncManager: pull failed', {
                    error: toError(error).message,
                })
            }
        })
    }

    private connectSocket(): void {
        const ctx = this.context()
        if (!ctx) return
        this.socket = new BackupWebSocketClient({
            baseUrl: config.backupBaseUrl,
            backupId: ctx.backupId,
            deviceId: ctx.deviceId,
            timestamp: () => new Date().toISOString(),
            withAuthSecretKey: withBackupAuthSecretKey,
            buildToken: buildBackupWebSocketToken,
            socketFactory: this.deps.socketFactory,
            onEvent: event => void this.handleSocketEvent(event, ctx.backupId),
        })
        void this.socket.connect()
    }

    async handleSocketEvent(
        event: BackupWebSocketEvent,
        backupId = this.state.getBackupId(),
    ): Promise<void> {
        switch (event.kind) {
            case 'itemsUpdated': {
                await this.runPull()
                break
            }
            // Unsigned, so only a hint: the pull's signed request has to be told
            // the same before anything is wiped.
            case 'backupDeleted': {
                if (backupId === null || this.state.getBackupId() !== backupId)
                    break
                await this.runPull()
                break
            }
            default: {
                break
            }
        }
    }
}

let instance: Nullable<BackupSyncManager> = null

export const initializeBackupSyncManager = (
    deps: BackupSyncManagerDeps,
): BackupSyncManager => {
    instance?.stop()
    instance = new BackupSyncManager(deps)
    return instance
}

export const getBackupSyncManager = (): BackupSyncManager => {
    if (instance === null) {
        throw new Error(
            'BackupSyncManager not initialized. Call initializeBackupSyncManager() first.',
        )
    }
    return instance
}
