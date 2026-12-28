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

import { onlineManager } from '@tanstack/react-query'
import {
    accountsChainAdapters,
    invalidateAccountChartsForAddresses,
    invalidateAccountQueries,
    invalidateAccountQueriesForAddresses,
    invalidateAccountQueriesForScope,
    subscribeToAccountChanges,
} from '@perawallet/wallet-core-accounts'
import {
    assetsChainAdapters,
    invalidateAssetQueries,
    invalidateAssetQueriesForScope,
} from '@perawallet/wallet-core-assets'
import {
    getAddressesWithHistory,
    hasCachedHistoryRows,
    invalidateSpendableBalanceQueries,
    invalidateTransactionQueries,
    invalidateTransactionQueriesForAddresses,
    invalidateTransactionQueriesForChain,
    invalidateTransactionQueriesForScope,
} from '@perawallet/wallet-core-transactions'
import {
    logger,
    calculateBackoff,
    createIntegrityHolds,
    deferToNextCycle,
    isBackoffDue,
    isIntegrityRequiredError,
    mapWithConcurrency,
    isPeraNetworkError,
    nextBackoff,
    type Backoff,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    parseScopeKey,
    toScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    broadcasterChainAdapters,
    reconcileOpenSubmissions,
    resetSubmissionBackoff,
    subscribeToSubmissionLedger,
} from '@perawallet/wallet-core-signing'
import {
    openDatabaseSession,
    type DatabaseSession,
} from '@perawallet/wallet-core-database'
import type { AssetSyncKind } from '../polling'
import type { SyncServiceDeps } from '../models'
import { useSyncCatchUpStore } from './catch-up-store'
import { groupAddressesByScope, type ScopeAddresses } from './scope-groups'
import {
    isRateLimitError,
    resolveCheckpointCursor,
    syncAccountsPhase,
    syncAssetsPhase,
    syncTransactionsPhase,
    type RefreshOptions,
    type SyncPhaseResult,
} from './sync-phases'

const POLL_INTERVAL = 3000
const MAX_BACKOFF_INTERVAL = 30_000
const BACKOFF_MULTIPLIER = 2

/** How often a paused tick re-checks. Only a counter read, so keep it snappy. */
const PAUSE_RECHECK_MS = 400

/**
 * Hard ceiling on a pause, after which sync resumes regardless of whether the
 * matching `resume()` ever arrived.
 *
 * The safety net for an unbalanced pause — a list unmounted mid-scroll, a
 * gesture whose end event never fires. Without it, one dropped `resume()` stops
 * background sync for the rest of the process. Expiry force-clears the count
 * rather than decrementing it, so a leak cannot accumulate across pauses.
 */
const MAX_PAUSE_MS = 5000

// Asset metadata has a long TTL and only new assets need fetching — and new
// assets only appear when holdings change (handled immediately). This interval
// is just a safety net to re-run the staleness check periodically; the
// per-tick whole-portfolio reads are otherwise skipped.
const ASSET_RESYNC_INTERVAL_MS = 10 * 60 * 1000
// Prices move, so refresh periodically even when holdings are unchanged. The
// re-price still walks all held ids (a follow-up will narrow this to assets
// that already carry a price via a join-based staleness check), so keep the
// cadence modest rather than per-tick.
// Must stay above PRICE_CACHE_TTL_MS in packages/assets price-syncer, or the
// TTL gate would classify every periodic pass as fresh and stop re-pricing.
const PRICE_RESYNC_INTERVAL_MS = 60 * 1000
// A change signal can miss activity, and every "unchanged" answer would keep
// the balance as it is indefinitely. A scope not read in full for this long is
// read anyway.
export const MAX_UNREAD_SCOPE_MS = 5 * 60 * 1000
// A forced pass (launch, return from background, MAX_UNREAD_SCOPE_MS) reads
// every scope, and each scope's asset, price and history writes land on the
// JS thread. All of them together starve touch handling; two leaves one slot
// free when a scope hangs on its endpoint.
const MAX_CONCURRENT_SCOPE_SYNCS = 2
const CHART_REFRESH_INTERVAL_MS = 5 * 60 * 1000
const CHANGED_CHART_REFRESH_INTERVAL_MS = 60 * 1000

type ScopeSyncOutcome = {
    hadTotalFailure: boolean
    hadAccountFailure: boolean
    isRateLimited: boolean
}

const CLEAN_OUTCOME: ScopeSyncOutcome = {
    hadTotalFailure: false,
    hadAccountFailure: false,
    isRateLimited: false,
}

const isFailedOutcome = (outcome: ScopeSyncOutcome): boolean =>
    outcome.hadTotalFailure ||
    outcome.hadAccountFailure ||
    outcome.isRateLimited

/** Addresses on one network, refreshed together. */
export type RefreshSource = { addresses: string[]; scope: ChainScope }

type RefreshRequest = RefreshOptions & {
    /**
     * A pull to refresh, as opposed to the refresh after a submission: the
     * charts and market data of each network read reload whatever the price
     * pass stored.
     */
    isPull?: boolean
}

type ChangeDecision = { changed: boolean; cursor: Nullable<number> }

const isRefusedCredential = (error: unknown): boolean =>
    isPeraNetworkError(error) && (error.status === 401 || error.status === 403)

export class SyncService {
    private timer: Nullable<ReturnType<typeof setTimeout>> = null
    private running = false
    // When each scope was last read in full, every account's history included
    // (epoch ms); a scope absent here is read without asking its change signal.
    // A signalled pass leaves it alone: it can skip quiet accounts' history.
    private scopeReadAt = new Map<ChainScopeKey, number>()
    // When each scope last asked for assets or prices, whether or not it got
    // them, so a quiet scope doesn't ask a failing source on every tick.
    private assetsAskedAt = new Map<ChainScopeKey, number>()
    // When each scope's change signal last answered "unchanged" (epoch ms).
    private signalUnchangedAt = new Map<ChainScopeKey, number>()
    // A scope whose change signal got a 401/403: the key is wrong/missing, a
    // config-level problem retrying every tick can't fix. Reset on
    // start()/restart() so a rebuilt or reconfigured session recovers.
    private authRefusedScopes = new Set<ChainScopeKey>()
    // Refused for this realm's integrity token; lifts when the token changes.
    private integrityHolds = createIntegrityHolds()
    // Pacing for a scope that failed its last pass, so one unhealthy endpoint
    // costs only its own scope. Cleared on restart() and on reconnect, and an
    // entry goes once its scope stops syncing (network switched).
    private scopeBackoffs = new Map<ChainScopeKey, Backoff>()
    // Until when each address's history is read on every pass (epoch ms),
    // because the history source can trail the balance that announced a row.
    // An absent address has not been read yet; Infinity is a failed read.
    private historyOwedUntil = new Map<ChainScopeKey, Map<string, number>>()
    private currentInterval: number
    // Coalesce query invalidations. invalidateAccountQueries fans out to every
    // mounted balance/summary/list query (a wide read each), so firing it
    // repeatedly in quick succession (back-to-back phases, rapid ticks) stacks
    // up redundant full re-reads on the single DB connection. A short trailing
    // debounce collapses bursts into one refetch pass.
    private invalidateTimers = new Map<
        string,
        { timer: ReturnType<typeof setTimeout>; run: () => void }
    >()
    // Guards against overlapping syncs. The poll loop self-reschedules (next
    // tick only after the current completes), but restart()/manual triggers
    // could otherwise start a second syncAll while a long fresh-import sync is
    // still running — stacking concurrent work on the DB.
    private syncInProgress = false
    // Bumped by stop(), so a pass still running from before it knows to stop
    // starting networks.
    private generation = 0
    // Ref-counted pause depth, and the ceiling timer that recovers from a
    // pause whose resume() never arrived. See pause().
    private pauseCount = 0
    private pauseDeadlineTimer: Nullable<ReturnType<typeof setTimeout>> = null
    // Unsubscribe handle for the onlineManager connectivity subscription, set
    // while running so an offline→online transition can trigger an immediate
    // tick. Cleared on stop() so the subscription lifecycle tracks running.
    private onlineUnsubscribe: Nullable<() => void> = null
    private ledgerUnsubscribe: Nullable<() => void> = null
    private accountChangeUnsubscribe: Nullable<() => void> = null
    private readonly baseInterval: number

    constructor(private readonly deps: SyncServiceDeps) {
        this.baseInterval = deps.pollIntervalMs ?? POLL_INTERVAL
        this.currentInterval = this.baseInterval
    }

    // A network's charts reload with its prices at most every
    // CHART_REFRESH_INTERVAL_MS: on an EVM chain one chart is dozens of backend
    // reads, and a price pass runs every minute per network. An open asset
    // screen's own backend reads follow the same clock. A chart still
    // reloads on mount once stale, and on a pull to refresh.
    private chartsRefreshedAt = new Map<ChainScopeKey, number>()

    // True when this pass should reload the charts, recording that it did.
    // The first pass after start only starts the clock: charts just loaded.
    private claimChartRefresh(scopeKey: ChainScopeKey, nowMs: number): boolean {
        const last = this.chartsRefreshedAt.get(scopeKey)
        if (last !== undefined && nowMs - last < CHART_REFRESH_INTERVAL_MS) {
            return false
        }
        this.chartsRefreshedAt.set(scopeKey, nowMs)
        return last !== undefined
    }

    // A changed account's charts reload at most every
    // CHANGED_CHART_REFRESH_INTERVAL_MS per network: an account that changes
    // every block would otherwise reload them each tick. A change is held, not
    // dropped, so its charts catch up within the interval.
    private heldChartAddresses = new Map<ChainScopeKey, Set<string>>()
    private changedChartsRefreshedAt = new Map<ChainScopeKey, number>()

    private refreshChangedCharts(
        scopeKey: ChainScopeKey,
        changedAddresses: readonly string[],
        nowMs: number,
    ): void {
        const held = this.heldChartAddresses.get(scopeKey) ?? new Set<string>()
        changedAddresses.forEach(address => held.add(address))
        this.heldChartAddresses.set(scopeKey, held)
        const last = this.changedChartsRefreshedAt.get(scopeKey)
        if (
            held.size === 0 ||
            (last !== undefined &&
                nowMs - last < CHANGED_CHART_REFRESH_INTERVAL_MS)
        ) {
            return
        }
        const addresses = [...held]
        held.clear()
        this.changedChartsRefreshedAt.set(scopeKey, nowMs)
        this.debouncedInvalidate(`account-charts:${scopeKey}`, () =>
            invalidateAccountChartsForAddresses(
                this.deps.queryClient,
                addresses,
            ),
        )
    }

    private debouncedInvalidate(
        key: string,
        run: () => void,
        delayMs = 250,
    ): void {
        const existing = this.invalidateTimers.get(key)
        if (existing) clearTimeout(existing.timer)
        this.invalidateTimers.set(key, {
            run,
            timer: setTimeout(() => {
                this.invalidateTimers.delete(key)
                run()
            }, delayMs),
        })
    }

    start(): void {
        if (this.running) return
        this.running = true
        // Subscribe once (per running session) so a reconnect wakes the loop
        // immediately instead of waiting out the current interval. Unsubscribed
        // in stop(), so this only fires while the service is meant to be polling.
        this.onlineUnsubscribe ??= onlineManager.subscribe(isOnline => {
            if (isOnline) this.handleReconnect()
        })
        // The spendable balance reads the ledger's open attempts, so a
        // broadcast must drop MAX and a settle bring it back. Debounced, since
        // a reconcile pass settles its rows in parallel.
        this.ledgerUnsubscribe ??= subscribeToSubmissionLedger(() =>
            this.debouncedInvalidate('spendable-balance', () =>
                invalidateSpendableBalanceQueries(this.deps.queryClient),
            ),
        )
        // A screen or mutation reads an account too. The pass after it finds
        // that state stored, and would skip its history when another changed.
        // A read can also land after its account was removed, which is owed none.
        this.accountChangeUnsubscribe ??= subscribeToAccountChanges(
            (address, scope) => {
                const { stores } = this.deps
                const isHeld = groupAddressesByScope(
                    stores.getAccountChainAddresses(),
                    stores.getSelectedScope,
                ).some(
                    group =>
                        toScopeKey(group.scope) === toScopeKey(scope) &&
                        group.addresses.includes(address),
                )
                if (isHeld) this.oweHistory(scope, [address])
            },
        )
        this.authRefusedScopes.clear()
        void this.tick()
    }

    stop(): void {
        this.running = false
        if (this.onlineUnsubscribe !== null) {
            this.onlineUnsubscribe()
            this.onlineUnsubscribe = null
        }
        if (this.ledgerUnsubscribe !== null) {
            this.ledgerUnsubscribe()
            this.ledgerUnsubscribe = null
        }
        if (this.accountChangeUnsubscribe !== null) {
            this.accountChangeUnsubscribe()
            this.accountChangeUnsubscribe = null
        }
        if (this.timer !== null) {
            clearTimeout(this.timer)
            this.timer = null
        }
        // Flush, don't drop: the writes these notify about are already in
        // SQLite, and the next tick diffs against that persisted state — so a
        // discarded notification leaves every mounted query stale until app
        // restart (nothing ever re-flags the account as changed).
        this.invalidateTimers.forEach(({ timer, run }) => {
            clearTimeout(timer)
            run()
        })
        this.invalidateTimers.clear()
        // A pause does not survive the service it was holding off. Leaving the
        // count set would carry into the next start() and suppress its first
        // ticks, with no caller left to resume.
        this.clearPauseDeadline()
        this.pauseCount = 0
        this.generation += 1
    }

    /**
     * Run a sync tick immediately after an offline→online transition, rather
     * than waiting out the scheduled interval. Respects the syncInProgress
     * guard (a running tick's finally reschedules) and cancels any pending
     * offline-scheduled timer so the reconnect tick isn't duplicated.
     */
    private handleReconnect(): void {
        if (!this.running) return
        // Ahead of the in-progress guard, so a reconnect mid-tick still has
        // the next tick read past the signal.
        this.scopeReadAt.clear()
        if (this.syncInProgress) return
        if (this.timer !== null) {
            clearTimeout(this.timer)
            this.timer = null
        }
        this.clearBackoffs()
        void this.tick()
    }

    // Pending sends too, or their rows would wait out a backoff from before
    // the reconnect while balances refresh at once.
    private clearBackoffs(): void {
        this.scopeBackoffs.clear()
        for (const { id } of this.deps.chains.list()) {
            if (broadcasterChainAdapters.has(id)) resetSubmissionBackoff(id)
        }
    }

    /**
     * Has the next tick read every scope without asking its change signal, for
     * a return from the background: balances may have moved while it was away.
     */
    markAllScopesStale(): void {
        this.scopeReadAt.clear()
    }

    restart(): void {
        this.stop()
        this.scopeReadAt.clear()
        this.signalUnchangedAt.clear()
        this.historyOwedUntil.clear()
        this.clearBackoffs()
        this.currentInterval = this.baseInterval
        this.start()
    }

    isRunning(): boolean {
        return this.running
    }

    isPaused(): boolean {
        return this.pauseCount > 0
    }

    /**
     * Asks the poll loop to hold off — for a caller that owns the JS thread for
     * a while, chiefly a list being scrolled (see `pauseSyncOnInteraction` on
     * PWFlatList). Cheap and safe to call whether or not sync is running.
     *
     * Ref-counted, because several such lists can be mounted at once (the
     * account tabs all stay mounted) and a plain flag would let one caller's
     * `resume()` cancel another's pause. Every `pause()` must be matched by a
     * `resume()`; {@link MAX_PAUSE_MS} covers the case where one isn't.
     */
    pause(): void {
        this.pauseCount++
        this.armPauseDeadline()
    }

    /** Balances one `pause()`. Extra calls are ignored rather than going negative. */
    resume(): void {
        if (this.pauseCount === 0) return
        this.pauseCount--
        if (this.pauseCount === 0) {
            this.clearPauseDeadline()
        }
    }

    /**
     * (Re-)arms from the most recent `pause()`, so the ceiling measures time
     * since the last pause rather than the first — nested or overlapping pauses
     * each get the full window instead of inheriting a spent one.
     */
    private armPauseDeadline(): void {
        this.clearPauseDeadline()
        this.pauseDeadlineTimer = setTimeout(() => {
            this.pauseDeadlineTimer = null
            // Force to zero, not a decrement: the point is to recover from a
            // caller that never resumed, and decrementing would leave the leak
            // in place.
            const abandoned = this.pauseCount
            this.pauseCount = 0
            logger.debug('Sync pause expired without resume', { abandoned })
        }, MAX_PAUSE_MS)
    }

    private clearPauseDeadline(): void {
        if (this.pauseDeadlineTimer !== null) {
            clearTimeout(this.pauseDeadlineTimer)
            this.pauseDeadlineTimer = null
        }
    }

    private async tick(): Promise<void> {
        // A sync is already running (e.g. a long fresh-import sync that outlived
        // its tick, or an overlapping restart). Skip — the in-progress tick's
        // finally reschedules, so the loop is preserved without stacking.
        if (this.syncInProgress) return

        // Connectivity gate: while offline, perform zero network work — no
        // change signal, no reads. The loop stays cheaply scheduled so
        // it resumes on its own, and the online-transition listener (subscribed
        // in start) triggers an immediate tick on reconnect.
        if (!onlineManager.isOnline()) {
            this.scheduleNextTick()
            return
        }

        // Paused by a caller — see pause(). A tick persists to SQLite once per
        // account per phase, and that work lands on the same JS thread a scroll
        // is being rendered on; a hitch mid-gesture is far more noticeable than
        // a list that is a moment staler.
        //
        // Rescheduled at the recheck interval rather than the poll interval, so
        // sync resumes promptly on unpause, and without touching
        // `currentInterval` — a pause is not a failure and must not feed the
        // backoff.
        if (this.isPaused()) {
            this.scheduleNextTick(PAUSE_RECHECK_MS)
            return
        }

        // Claimed before the first await below: the reconcile pass issues
        // network probes, and a reconnect landing mid-pass would otherwise
        // pass handleReconnect's guard and start a second overlapping tick.
        this.syncInProgress = true
        const generation = this.generation

        try {
            await this.reconcileSubmissions()

            const { stores } = this.deps
            const groups = groupAddressesByScope(
                stores.getAccountChainAddresses(),
                stores.getSelectedScope,
            ).filter(({ scope }) => accountsChainAdapters.has(scope.chainId))
            const session = openDatabaseSession()

            const groupKeys = new Set(
                groups.map(({ scope }) => toScopeKey(scope)),
            )
            for (const key of this.scopeBackoffs.keys()) {
                if (!groupKeys.has(key)) this.scopeBackoffs.delete(key)
            }

            const nowMs = Date.now()
            const due = groups.filter(({ scope }) =>
                isBackoffDue(this.scopeBackoffs.get(toScopeKey(scope)), nowMs),
            )
            // Only a scope with no read since it was last marked stale: launch,
            // a return from the background, a reconnect, or a send settling on
            // its chain. The periodic re-read of a scope already shown as
            // current is not worth a spinner.
            const catchingUp = new Set(
                due
                    .map(({ scope }) => toScopeKey(scope))
                    .filter(key => !this.scopeReadAt.has(key)),
            )
            const publishCatchUp = () =>
                useSyncCatchUpStore
                    .getState()
                    .setPendingScopeKeys([...catchingUp])
            if (catchingUp.size > 0) publishCatchUp()
            const results = await mapWithConcurrency(
                due,
                MAX_CONCURRENT_SCOPE_SYNCS,
                async group => {
                    // A pass over every scope outlasts the tick-start check,
                    // so a scroll begun mid-pass holds the scopes still to
                    // start. stop() and MAX_PAUSE_MS both end the wait.
                    while (this.isPaused()) {
                        await deferToNextCycle(PAUSE_RECHECK_MS)
                    }
                    // Stopped or restarted since the pass began: the rest
                    // would read with the old selected scopes, and a restarted
                    // loop waits for this pass before its own first read.
                    if (generation !== this.generation) return CLEAN_OUTCOME
                    try {
                        return await this.syncScope(group, session)
                    } finally {
                        if (catchingUp.delete(toScopeKey(group.scope))) {
                            publishCatchUp()
                        }
                    }
                },
            )
            // restart() has already reset what these would update.
            if (generation !== this.generation) return
            let failedCount = 0
            results.forEach((result, index) => {
                if (this.recordScopeResult(due[index].scope, result, nowMs)) {
                    failedCount++
                }
            })

            // The loop backs off only when every scope that ran failed; a
            // scope that failed alone is paced by its own backoff. A tick that
            // finds every scope still waiting ran nothing, so it leaves the
            // interval as it is (a timer firing slightly early must not
            // reset the loop mid-outage).
            const isEveryScopeWaiting = groups.length > 0 && due.length === 0
            if (!isEveryScopeWaiting) {
                this.currentInterval =
                    due.length > 0 && failedCount === due.length
                        ? calculateBackoff(
                              this.currentInterval,
                              BACKOFF_MULTIPLIER,
                              MAX_BACKOFF_INTERVAL,
                          )
                        : this.baseInterval
            }
        } catch (error) {
            logger.warn('Sync tick failed', { error })
            this.currentInterval = calculateBackoff(
                this.currentInterval,
                BACKOFF_MULTIPLIER,
                MAX_BACKOFF_INTERVAL,
            )
        } finally {
            // A tick that threw part-way must not leave the spinner on.
            if (useSyncCatchUpStore.getState().pendingScopeKeys.length > 0) {
                useSyncCatchUpStore.getState().setPendingScopeKeys([])
            }
            this.syncInProgress = false
            // A restart mid-pass found the loop busy and left the restarted
            // session's first read to this tick.
            this.scheduleNextTick(
                generation === this.generation ? undefined : 0,
            )
        }
    }

    /** Returns true when the scope failed. */
    private recordScopeResult(
        scope: ChainScope,
        result: PromiseSettledResult<ScopeSyncOutcome>,
        tickStartedAtMs: number,
    ): boolean {
        const key = toScopeKey(scope)
        let isFailed: boolean
        if (result.status === 'rejected') {
            isFailed = true
            if (isRateLimitError(result.reason)) {
                logger.warn('Sync scope rate limited', { scope })
            } else {
                logger.warn('Sync scope failed', {
                    scope,
                    error: result.reason,
                })
            }
        } else {
            if (result.value.isRateLimited) {
                logger.warn('Sync scope rate limited', { scope })
            }
            isFailed = isFailedOutcome(result.value)
        }

        if (!isFailed) {
            this.scopeBackoffs.delete(key)
            return false
        }
        this.scopeBackoffs.set(
            key,
            nextBackoff(this.scopeBackoffs.get(key), tickStartedAtMs, {
                firstIntervalMs: calculateBackoff(
                    this.baseInterval,
                    BACKOFF_MULTIPLIER,
                    MAX_BACKOFF_INTERVAL,
                ),
                multiplier: BACKOFF_MULTIPLIER,
                maxIntervalMs: MAX_BACKOFF_INTERVAL,
            }),
        )
        return true
    }

    /** `delayMs` overrides the current interval without disturbing backoff. */
    private scheduleNextTick(delayMs?: number): void {
        if (!this.running) return
        this.timer = setTimeout(
            () => void this.tick(),
            delayMs ?? this.currentInterval,
        )
    }

    /**
     * Settles open submission-attempt rows of every chain that broadcasts.
     * Per chain rather than per account group, so rows still settle once no
     * account is left on the chain. Bounded, a no-op when
     * nothing is open, and never throws.
     */
    private async reconcileSubmissions(): Promise<void> {
        for (const { id } of this.deps.chains.list()) {
            if (!broadcasterChainAdapters.has(id)) continue
            const summary = await reconcileOpenSubmissions(id)
            if (summary.confirmed + summary.failed + summary.progressed > 0) {
                // A settled or progressed row changes the pending history row's status, and
                // history queries are DB-cached with staleTime: Infinity, so a
                // settle on a no-work tick would otherwise leave a stale row.
                // Only the settled chain's: another chain's backend-read
                // History would refetch for nothing.
                invalidateTransactionQueriesForChain(this.deps.queryClient, id)
                for (const key of this.scopeReadAt.keys()) {
                    if (parseScopeKey(key).chainId === id) {
                        this.scopeReadAt.delete(key)
                    }
                }
            }
        }
    }

    private async syncScope(
        group: ScopeAddresses,
        session: DatabaseSession,
    ): Promise<ScopeSyncOutcome> {
        session.assertOpen()
        const { scope, addresses } = group
        const key = toScopeKey(scope)

        const nowMs = Date.now()
        const lastReadAt = this.scopeReadAt.get(key)
        const unreadMs =
            lastReadAt === undefined ? Infinity : nowMs - lastReadAt
        // Negative when the device clock moved back; read rather than stall.
        if (unreadMs < 0 || unreadMs >= MAX_UNREAD_SCOPE_MS) {
            this.scopeReadAt.set(key, nowMs)
            return this.syncScopeState(scope, addresses, null, session, {
                shouldReadAllHistory: true,
            })
        }

        const cursor = this.deps.stores.getChangeCursor(scope)
        const signal = await this.readChangeSignal(scope, addresses, cursor)
        // A wipe has just cleared the cursor.
        session.assertOpen()
        if (!signal.changed) {
            // Forward only: a signal source behind the reads' node would
            // otherwise rewind the cursor and re-sync what was already read.
            if (
                typeof signal.cursor === 'number' &&
                Number.isFinite(signal.cursor) &&
                (cursor === null || signal.cursor > cursor)
            ) {
                this.deps.stores.setChangeCursor(scope, signal.cursor)
            }
            // Nothing new to read, but a change held earlier may now be due.
            this.refreshChangedCharts(key, [], nowMs)
            const askedAt = this.assetsAskedAt.get(key)
            if (
                askedAt !== undefined &&
                nowMs - askedAt < PRICE_RESYNC_INTERVAL_MS
            ) {
                return CLEAN_OUTCOME
            }
            // Prices move while accounts are quiet: no account to read, but
            // the asset pass may be due.
            return this.syncScopeState(scope, [], null, session)
        }
        return this.syncScopeState(
            scope,
            addresses,
            signal.cursor ?? null,
            session,
        )
    }

    /**
     * Whether `scope` has anything to read. Deliberately does NOT advance the
     * cursor on a change — that happens in syncScopeState (see
     * resolveCheckpointCursor) only after the pass actually observed the new
     * state. Advancing up front loses updates: if the data source still lags
     * the signal's source when we read it, every subsequent tick asks
     * "anything since R?" and is told no, so the stale balances stick until
     * unrelated on-chain activity.
     */
    private async readChangeSignal(
        scope: ChainScope,
        addresses: string[],
        cursor: Nullable<number>,
    ): Promise<ChangeDecision> {
        const adapter = accountsChainAdapters.get(scope.chainId)
        if (!adapter.fetchChangeSignal) {
            return { changed: true, cursor: null }
        }

        const key = toScopeKey(scope)
        // This backs off the signal REQUEST only: the account reads use other
        // credentials, so a never-synced scope still needs its force-sync.
        if (
            this.authRefusedScopes.has(key) ||
            this.integrityHolds.isHeld(key)
        ) {
            return { changed: cursor === null, cursor: null }
        }

        const unchangedAt = this.signalUnchangedAt.get(key)
        if (unchangedAt !== undefined) {
            const quietMs = Date.now() - unchangedAt
            // Negative when the device clock moved back; ask rather than stall.
            if (
                quietMs >= 0 &&
                quietMs < (this.deps.quietSignalIntervalMs ?? 0)
            ) {
                return { changed: false, cursor: null }
            }
        }

        try {
            const signal = await adapter.fetchChangeSignal(
                addresses,
                scope,
                cursor,
            )
            if (signal.changed) {
                this.signalUnchangedAt.delete(key)
            } else {
                this.signalUnchangedAt.set(key, Date.now())
            }
            return signal
        } catch (error) {
            if (isIntegrityRequiredError(error)) {
                this.integrityHolds.hold(key, error)
                logger.info(
                    'Change signal refused for its integrity token; held until the token changes',
                    { scope, isCredentialSent: error.hadToken },
                )
                return { changed: cursor === null, cursor: null }
            }
            const isRefused = isRefusedCredential(error)
            if (isRefused) {
                this.authRefusedScopes.add(key)
                logger.warn(
                    'Change signal refused (401/403); not asked again until restart',
                    {
                        scope,
                        status: isPeraNetworkError(error)
                            ? error.status
                            : undefined,
                    },
                )
            }
            // A never-synced scope must sync regardless of the refusal — see
            // the authRefusedScopes guard above.
            if (cursor === null) return { changed: true, cursor: null }
            if (isRefused) return { changed: false, cursor: null }
            // Rethrown so the scope backs off — swallowing here kept a
            // persistently failing signal retrying at the base interval.
            throw error
        }
    }

    // Phase order matters: the cursor advances off the account pass, and the
    // asset gate reads that pass's holdings change.
    private async syncScopeState(
        scope: ChainScope,
        addresses: string[],
        fallbackCursor: Nullable<number>,
        session: DatabaseSession,
        { shouldReadAllHistory = false } = {},
    ): Promise<ScopeSyncOutcome> {
        let isRateLimited = false
        // Tracked across all phases because allSettled absorbs non-429 failures,
        // so a pass can make zero progress without ever throwing.
        let hadAnySuccess = false
        let hadAnyFailure = false
        const recordOutcome = (phase: SyncPhaseResult<unknown>) => {
            if (phase.hasSuccess) hadAnySuccess = true
            if (phase.hasFailure) hadAnyFailure = true
            if (phase.isRateLimited) isRateLimited = true
        }

        const accountPass = await syncAccountsPhase(
            addresses,
            scope,
            'account',
            session,
        )
        // Before the cursor moves: a wipe has just cleared it.
        session.assertOpen()
        recordOutcome(accountPass)

        const cursor = resolveCheckpointCursor(
            accountPass.results,
            fallbackCursor,
        )
        if (cursor !== null) {
            this.deps.stores.setChangeCursor(scope, cursor)
        }

        // Invalidation forces a wide DB re-read per account, so skip the
        // unchanged ones — which is the common tick.
        const { changedAddresses } = accountPass
        // Before the asset pass, which can throw with the cursor already moved.
        this.oweHistory(
            scope,
            addresses.filter(
                (address, index) =>
                    changedAddresses.includes(address) ||
                    accountPass.results[index].status === 'rejected',
            ),
        )
        // Keyed per scope: the debounce keeps only the latest run per key, so
        // a shared key would drop the earlier scope's addresses.
        if (changedAddresses.length > 0) {
            this.debouncedInvalidate(`accounts:${toScopeKey(scope)}`, () =>
                invalidateAccountQueriesForAddresses(
                    this.deps.queryClient,
                    changedAddresses,
                    { includeCharts: false },
                ),
            )
        }

        const nowMs = Date.now()
        this.refreshChangedCharts(toScopeKey(scope), changedAddresses, nowMs)
        const dueKinds = this.dueAssetKinds(
            scope,
            nowMs,
            accountPass.hasHoldingsChanged,
        )
        if (dueKinds.length > 0) {
            this.assetsAskedAt.set(toScopeKey(scope), nowMs)
            const assetPass = await syncAssetsPhase(
                scope,
                dueKinds,
                'asset-metadata-or-prices',
                session,
            )
            session.assertOpen()
            recordOutcome(assetPass)
            // Only on success, so a failed pass retries next tick instead of
            // waiting out the interval.
            for (const kind of assetPass.succeededKinds) {
                this.deps.stores.setLastSyncAt(scope, kind, nowMs)
            }
            // Skipped when nothing was stored. Account queries go too:
            // the balance/holdings read joins in metadata + price, but only
            // this network's assets changed.
            if (assetPass.hasWrites) {
                const scopeKey = toScopeKey(scope)
                const includeCharts = this.claimChartRefresh(scopeKey, nowMs)
                this.debouncedInvalidate(`assets:${scopeKey}`, () =>
                    invalidateAssetQueriesForScope(
                        this.deps.queryClient,
                        scope,
                        { includeNetworkReads: includeCharts },
                    ),
                )
                this.debouncedInvalidate(`accounts-assets:${scopeKey}`, () =>
                    invalidateAccountQueriesForScope(
                        this.deps.queryClient,
                        scope,
                        { includeCharts },
                    ),
                )
            }
        }

        // A signalled change no balance explains could be any account's.
        const historyAddresses =
            shouldReadAllHistory || changedAddresses.length === 0
                ? addresses
                : await this.addressesOwedHistory(scope, addresses)
        const txPass = await syncTransactionsPhase(
            historyAddresses,
            scope,
            'transactions',
            session,
        )
        this.recordHistoryReads(scope, historyAddresses, txPass.results)
        recordOutcome(txPass)
        // Per scope, like the accounts key above.
        const transactionsKey = `transactions:${toScopeKey(scope)}`
        if (!hasCachedHistoryRows(scope.chainId)) {
            // No cached rows, so History reads the backend: refetch it only
            // for the accounts whose state changed, not on every pass.
            if (changedAddresses.length > 0) {
                this.debouncedInvalidate(transactionsKey, () =>
                    invalidateTransactionQueriesForAddresses(
                        this.deps.queryClient,
                        changedAddresses,
                        scope,
                    ),
                )
            }
        } else if (txPass.hasSuccess) {
            // Skipped when every fetch was rejected — invalidation forces a DB
            // re-read with no new data to surface.
            this.debouncedInvalidate(transactionsKey, () =>
                invalidateTransactionQueriesForScope(
                    this.deps.queryClient,
                    scope,
                ),
            )
        }

        return {
            // With no account to read, only the asset pass ran. It has its own
            // pacing, and its failure must not slow the change signal down.
            hadTotalFailure:
                addresses.length > 0 && hadAnyFailure && !hadAnySuccess,
            // Rejections freeze the cursor (see resolveCheckpointCursor), so
            // the caller must back off or it re-syncs the scope every tick.
            hadAccountFailure: accountPass.hasFailure,
            isRateLimited,
        }
    }

    private historyOwedOn(scope: ChainScope): Map<string, number> {
        const key = toScopeKey(scope)
        const owed = this.historyOwedUntil.get(key) ?? new Map<string, number>()
        this.historyOwedUntil.set(key, owed)
        return owed
    }

    private oweHistory(scope: ChainScope, addresses: readonly string[]): void {
        const owed = this.historyOwedOn(scope)
        const until = Date.now() + MAX_UNREAD_SCOPE_MS
        addresses.forEach(address => owed.set(address, until))
    }

    private async addressesOwedHistory(
        scope: ChainScope,
        addresses: string[],
    ): Promise<string[]> {
        // Its history is read on demand, so there are no rows to look for.
        if (!hasCachedHistoryRows(scope.chainId)) return addresses
        const owed = this.historyOwedOn(scope)
        const nowMs = Date.now()
        const withHistory = new Set(
            await getAddressesWithHistory({ addresses, scope }),
        )
        return addresses.filter(
            address =>
                !withHistory.has(address) ||
                nowMs < (owed.get(address) ?? Infinity),
        )
    }

    private recordHistoryReads(
        scope: ChainScope,
        addresses: readonly string[],
        results: readonly PromiseSettledResult<void>[],
    ): void {
        const owed = this.historyOwedOn(scope)
        results.forEach(({ status }, index) => {
            const address = addresses[index]
            const until = owed.get(address)
            if (status === 'rejected') {
                owed.set(address, Infinity)
            } else if (until === undefined) {
                owed.set(address, 0)
            } else if (until === Infinity) {
                // It may have failed right after a change, so it is owed the
                // same following passes.
                this.oweHistory(scope, [address])
            }
        })
    }

    // The whole-portfolio asset reads are expensive, so each kind runs on a
    // holdings change or once its coarse interval has elapsed, not every tick.
    // The timestamps are persisted per scope, so a relaunch or a network
    // switch back resumes the interval rather than re-pricing straight away.
    private dueAssetKinds(
        scope: ChainScope,
        nowMs: number,
        hasHoldingsChanged: boolean,
    ): AssetSyncKind[] {
        const isDue = (kind: AssetSyncKind, intervalMs: number): boolean => {
            if (hasHoldingsChanged) return true
            const elapsedMs =
                nowMs - (this.deps.stores.getLastSyncAt(scope, kind) ?? 0)
            // Negative when the device clock moved back past a persisted
            // timestamp; without this the pass stalls until the clock catches up.
            return elapsedMs < 0 || elapsedMs >= intervalMs
        }
        const kinds: AssetSyncKind[] = []
        if (isDue('assets', ASSET_RESYNC_INTERVAL_MS)) kinds.push('assets')
        if (
            assetsChainAdapters.has(scope.chainId) &&
            isDue('prices', PRICE_RESYNC_INTERVAL_MS)
        ) {
            kinds.push('prices')
        }
        return kinds
    }

    invalidateQueries(): void {
        invalidateAccountQueries(this.deps.queryClient)
        invalidateAssetQueries(this.deps.queryClient)
        invalidateTransactionQueries(this.deps.queryClient)
    }

    /**
     * Targeted refresh for a specific set of addresses on a specific network.
     * Pulls fresh account info and recent transactions for each address from
     * the indexer, persists to the local DB, and invalidates the related
     * query caches so observers re-read the new state.
     *
     * Used by post-submission auto-refresh paths (see
     * `submitAndAutoRefresh` in @perawallet/wallet-core-signing) to update
     * sender/receiver balances as soon as a transaction confirms, and by
     * pull-to-refresh, without waiting for the next periodic tick. Failures
     * are logged but never thrown — the periodic tick is the safety net.
     */
    async refreshAccounts(
        addresses: string[],
        scope: ChainScope,
        options?: RefreshRequest,
    ): Promise<void> {
        return this.refreshSources([{ addresses, scope }], options)
    }

    /**
     * `refreshAccounts` over several networks at once, as one pull on an
     * account holding several chains. Each network reads on its own, so a
     * failing one never holds back the rest; the app-wide invalidations fire
     * once for the lot. Rejects with the first failure after the others land.
     */
    async refreshSources(
        sources: readonly RefreshSource[],
        { isPull = false, ...options }: RefreshRequest = {},
    ): Promise<void> {
        const targets = sources.filter(({ addresses }) => addresses.length > 0)
        if (targets.length === 0) return

        const reads = await Promise.allSettled(
            targets.map(({ addresses, scope }) =>
                this.readRefreshSource(addresses, scope, options),
            ),
        )
        const landed = targets.flatMap((target, index) => {
            const read = reads[index]!
            return read.status === 'fulfilled'
                ? [{ ...target, ...read.value }]
                : []
        })

        const refreshed = landed.filter(read => read.hasAssetsRefreshed)
        if (refreshed.some(read => read.hasHoldingsChanged)) {
            invalidateAssetQueries(this.deps.queryClient)
        } else {
            // Prices alone: only this network's reads, as on the tick. The
            // other accounts' balances join in the same prices.
            refreshed.forEach(({ scope }) =>
                invalidateAccountQueriesForScope(this.deps.queryClient, scope, {
                    includeCharts: false,
                }),
            )
            // The user asked for a pull, so its charts and market data reload
            // even when the tick has just stored the same prices.
            ;(isPull ? landed : refreshed).forEach(({ scope }) =>
                invalidateAssetQueriesForScope(this.deps.queryClient, scope, {
                    includeNetworkReads: isPull,
                }),
            )
        }
        // A holdings change ripples beyond the refreshed addresses (any
        // mounted account read joins in the just-fetched asset metadata and
        // prices), so match the tick's broad accounts pass in that case.
        // Otherwise scope to the refreshed addresses — including the
        // multi-account wealth chart, which must reflect the send immediately.
        if (landed.some(read => read.hasHoldingsChanged)) {
            invalidateAccountQueries(this.deps.queryClient)
        } else if (landed.length > 0) {
            invalidateAccountQueriesForAddresses(
                this.deps.queryClient,
                landed.flatMap(({ addresses }) => addresses),
                { includeMultiAccountKeys: true },
            )
        }
        landed.forEach(({ addresses, scope }) =>
            invalidateTransactionQueriesForAddresses(
                this.deps.queryClient,
                addresses,
                scope,
                { shouldRefetchAllPages: true },
            ),
        )

        const failed = reads.find(read => read.status === 'rejected')
        if (failed) throw failed.reason
    }

    private async readRefreshSource(
        addresses: string[],
        scope: ChainScope,
        options?: RefreshOptions,
    ): Promise<{ hasHoldingsChanged: boolean; hasAssetsRefreshed: boolean }> {
        const session = openDatabaseSession()
        const accountPass = await syncAccountsPhase(
            addresses,
            scope,
            'refresh-accounts',
            session,
            options,
        )
        // The next pass finds this state already stored, so it can't tell that
        // these accounts have just changed.
        this.oweHistory(scope, addresses)
        await syncTransactionsPhase(
            addresses,
            scope,
            'refresh-transactions',
            session,
        )

        // New holdings land here with no metadata or price, so the asset row
        // renders a skeleton. Enrich immediately rather than waiting for the
        // coarse tick, which by then sees the holding already persisted
        // (holdingsChanged === false) and won't fetch until the interval elapses.
        // Unchanged holdings still need their prices: a pull asks for them too.
        const { hasHoldingsChanged } = accountPass
        // Self-contained so a read failure here can't skip the invalidations.
        try {
            const assetPass = await syncAssetsPhase(
                scope,
                hasHoldingsChanged ? ['assets', 'prices'] : ['prices'],
                'refresh-asset-metadata-or-prices',
                session,
            )
            return {
                hasHoldingsChanged,
                hasAssetsRefreshed: assetPass.hasWrites,
            }
        } catch (error) {
            logger.warn('Refresh asset enrichment failed', {
                scope,
                error:
                    error instanceof Error
                        ? { message: error.message, stack: error.stack }
                        : error,
            })
            return { hasHoldingsChanged, hasAssetsRefreshed: false }
        }
    }
}
