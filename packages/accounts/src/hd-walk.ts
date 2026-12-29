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
    addressCodecs,
    buildHdPath,
    hdPathHolds,
    keyDerivations,
    signingSchemeKey,
    type ChainId,
    type ChainScope,
    type DerivedKey,
    type DeriveOpts,
    type HdPathIndex,
    type HdPathTemplate,
} from '@perawallet/wallet-core-chain-contract'
import {
    selectChainNetworkId,
    useNetworkStore,
} from '@perawallet/wallet-core-chain-shared'
import { kmsCore } from '@perawallet/wallet-core-kms'
import {
    deferToNextCycle,
    isChainRefusedError,
    isPeraNetworkError,
    isTransientNetworkError,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type {
    AccountChains,
    ChainAccount,
    HdIndex,
    HdIndexLimit,
} from './models'
import { hdPathsOf } from './credentials'
import { findHdPathIndex } from './hd-path'
import { accountsChainAdapters, type GetPublicKey } from './chain-adapter'

// How long the walk may hear nothing from any chain, once one has answered,
// before the chains still pending are dropped and named as unchecked. Every
// batch waits for every chain, so a silent one would hold the walk back. Any
// chain's answer restarts it, because lookups queue behind one another across
// chains: a healthy chain waiting its turn must not read as a dead one. It
// doesn't run before the first answer: on a slow link that answer is slow for
// every chain, and cutting them all would fail an import that only needed time.
// Keep it above one lookup's own timeout, whatever the lookup is: a chain
// can't answer before its lookups settle, so a shorter window cuts a lookup
// that was about to succeed. Each ask of a batch gets its own window.
const CHAIN_PROBE_IDLE_TIMEOUT_MS = 8000
// The pause before a batch is asked once more, long enough for a rate limit
// or a dropped connection to clear.
const PROBE_RETRY_DELAY_MS = 1000

const isTemporaryProbeFailure = (error: unknown): boolean =>
    !isChainRefusedError(error) &&
    (isTransientNetworkError(error) ||
        (isPeraNetworkError(error) && error.status === 429))

/** One answer per index, in order: `true` when the index has activity. */
export type HdBatchProbe = (indices: readonly HdIndex[]) => Promise<boolean[]>

type WalkHdTreeParams = {
    probe: HdBatchProbe
    /**
     * The paths being walked. Each index takes the largest gap and index limit
     * among them; with no path nothing is probed.
     */
    paths: readonly HdPathTemplate[]
    /**
     * Stops at the paths' index limits, or past the highest held number plus
     * the gap when that is further. False by default: a single-chain search
     * derives in memory.
     */
    isBounded?: boolean
    /** Each raises its limit by one more index limit. */
    extendLimits?: readonly HdIndexLimit[]
    /** Once aborted, no further batch starts; the walk resolves to what it found. */
    signal?: AbortSignal
    /** Called with each account index's active keys once the gaps confirm them. */
    onFound?: (indices: readonly HdIndex[]) => void
    /** Called once, as the walk ends, with the limits it stopped at while a gap was still open. */
    onLimitReached?: (limits: HdIndexLimit[]) => void
    /**
     * Indexes the wallet already holds. They keep both gaps open as an active
     * index would, so a walk narrowed to some chains still reaches them.
     */
    heldIndexes?: readonly HdIndex[]
}

/** How far one index of a path is walked. */
type IndexRange = {
    gapLimit: number
    /** The first number never probed, given the highest held one. */
    limitPast: (heldIndex: number) => number
    /** Called when the walk stops there with the gap still open. */
    onLimit?: () => void
}

type ScanLimits = {
    keyIndexes: IndexRange
    /** The highest key index held on each account index. */
    heldKeyIndexes: ReadonlyMap<number, number>
    signal?: AbortSignal
}

// Held indexes keep the gap open, so a limit short of them would cut the walk
// off from accounts the wallet already has.
const limitPastHeld = (
    limit: number,
    heldIndex: number,
    gapLimit: number,
    extension: number,
): number =>
    (heldIndex < 0 ? limit : Math.max(limit, heldIndex + 1 + gapLimit)) +
    extension

// Positions are shared between chains, so no chain stops short of its own
// policy: the largest gap and index limit of any path win.
const indexRange = (
    paths: readonly HdPathTemplate[],
    index: HdPathIndex,
    isBounded: boolean,
    isExtended: boolean,
    onLimit: () => void,
): IndexRange => {
    const policies = paths.flatMap(path =>
        path.segments.flatMap(segment =>
            'index' in segment && segment.index === index ? [segment.walk] : [],
        ),
    )
    // An index no path has a segment for only ever takes 0.
    if (policies.length === 0) return { gapLimit: 1, limitPast: () => 1 }
    const gapLimit = Math.max(...policies.map(policy => policy.gapLimit))
    const indexLimit = Math.max(...policies.map(policy => policy.indexLimit))
    return {
        gapLimit,
        limitPast: heldIndex =>
            limitPastHeld(
                isBounded ? indexLimit : Infinity,
                heldIndex,
                gapLimit,
                isExtended ? indexLimit : 0,
            ),
        onLimit,
    }
}

export const hdPathKey = ({ account, keyIndex }: HdIndex): string =>
    `${account}/${keyIndex}`

const byPath = (a: HdIndex, b: HdIndex): number =>
    a.account !== b.account ? a.account - b.account : a.keyIndex - b.keyIndex

async function scanAccountIndex(
    account: number,
    { keyIndexes, heldKeyIndexes, signal }: ScanLimits,
    probe: HdBatchProbe,
): Promise<HdIndex[]> {
    const heldKeyIndex = heldKeyIndexes.get(account) ?? -1
    const keyIndexLimit = keyIndexes.limitPast(heldKeyIndex)
    const active: HdIndex[] = []
    let keyGap = 0
    let keyIndex = 0

    while (keyGap < keyIndexes.gapLimit && !signal?.aborted) {
        if (keyIndex >= keyIndexLimit) {
            keyIndexes.onLimit?.()
            break
        }
        // Only the keys still needed to close the gap: one active key reopens
        // it, and the next batch is sized again, so nothing found is missed.
        const size = Math.min(
            keyIndexes.gapLimit - keyGap,
            keyIndexLimit - keyIndex,
        )
        const batch = Array.from({ length: size }, (_, i) => ({
            account,
            keyIndex: keyIndex + i,
        }))
        // Inactive rather than thrown, so a dropped batch keeps the keys this
        // index already found; the gap still ends the scan.
        const results = await probe(batch).catch(() => batch.map(() => false))

        for (const [i, index] of batch.entries()) {
            if (results[i]) {
                active.push(index)
                keyGap = 0
            } else if (index.keyIndex <= heldKeyIndex) {
                keyGap = 0
            } else {
                keyGap++
            }
            if (keyGap >= keyIndexes.gapLimit) break
        }

        keyIndex += size
    }

    return active
}

/**
 * Walks an HD tree until a gap's worth of consecutive inactive keys ends an
 * account index and a gap's worth of consecutive account indexes with no active
 * key ends the walk. A batch whose probe rejects reads as inactive. A bounded
 * walk never probes past the paths' index limits, warning when it stops there
 * with the gap still open. Resolves to the active indexes, by account then key
 * index.
 */
export async function walkHdTree({
    probe,
    paths,
    isBounded = false,
    extendLimits = [],
    signal,
    onFound,
    onLimitReached,
    heldIndexes = [],
}: WalkHdTreeParams): Promise<HdIndex[]> {
    if (paths.length === 0) return []
    const found: HdIndex[] = []
    let accountGap = 0
    let accountIndex = 0
    const reached = new Set<HdIndexLimit>()
    const heldAccountIndex = Math.max(
        -1,
        ...heldIndexes.map(({ account }) => account),
    )
    const rangeOf = (index: HdPathIndex): IndexRange =>
        indexRange(
            paths,
            index,
            isBounded,
            extendLimits.includes(index === 'account' ? 'account' : 'key'),
            () => {
                reached.add(index === 'account' ? 'account' : 'key')
            },
        )
    const accountIndexes = rangeOf('account')
    const accountIndexLimit = accountIndexes.limitPast(heldAccountIndex)
    const heldKeyIndexes = new Map<number, number>()
    for (const { account, keyIndex } of heldIndexes) {
        heldKeyIndexes.set(
            account,
            Math.max(heldKeyIndexes.get(account) ?? -1, keyIndex),
        )
    }
    const limits: ScanLimits = {
        keyIndexes: rangeOf('keyIndex'),
        heldKeyIndexes,
        signal,
    }

    while (accountGap < accountIndexes.gapLimit && !signal?.aborted) {
        if (accountIndex >= accountIndexLimit) {
            accountIndexes.onLimit?.()
            break
        }
        // As above, for account indexes: a batch past the one that closes the
        // gap costs a probe per key on every chain and is never read.
        const size = Math.min(
            accountIndexes.gapLimit - accountGap,
            accountIndexLimit - accountIndex,
        )
        const results = await Promise.allSettled(
            Array.from({ length: size }, (_, i) =>
                scanAccountIndex(accountIndex + i, limits, probe),
            ),
        )

        for (const [i, result] of results.entries()) {
            if (result.status === 'fulfilled' && result.value.length > 0) {
                found.push(...result.value)
                onFound?.(result.value)
                accountGap = 0
            } else if (accountIndex + i <= heldAccountIndex) {
                accountGap = 0
            } else {
                accountGap++
            }
            if (accountGap >= accountIndexes.gapLimit) break
        }

        accountIndex += size
    }

    if (reached.size > 0) {
        const stoppedAt = [...reached].sort()
        logger.warn(
            'HD walk stopped at its index limits with activity still being found',
            {
                limits: stoppedAt,
                accountIndexLimit,
                keyIndexLimit: limits.keyIndexes.limitPast(-1),
            },
        )
        onLimitReached?.(stoppedAt)
    }
    return found.sort(byPath)
}

/** Activity on a path other than a chain's first. */
export type HdPathActivity = {
    chainId: ChainId
    hdPath: HdPathTemplate
    address: string
}

export type ProbedHdIndex = {
    index: HdIndex
    /** Every chain's entry at `index` on its first path; one derived in memory has no `keyPairId`, as nothing was saved. */
    derived: AccountChains
    /** The chains with activity at `index` on their first path; empty when none or past the walk's gap. */
    active: AccountChains
    /** Present only when some other path had activity at `index`. No key is kept for these. */
    activeOnOtherPaths?: readonly HdPathActivity[]
}

/** One address a chain is asked about in a batch. */
type PathQuery = {
    /** Which of the batch's indexes it is at. */
    position: number
    hdPath: HdPathTemplate
    isFirstPath: boolean
    /** Undefined when the key failed to derive. */
    entry: Optional<ChainAccount>
}

/**
 * How far a chain answered one probed batch. `answered`: every index derived
 * and the chain answered for every address. `partial`: it answered some, but
 * left an address unanswered after it was asked once more, or an index failed
 * to derive. `failed`: the probe rejected, or no index derived. `refused`: the
 * backend has the chain switched off, so checking it again can't help.
 */
export type HdProbeOutcome = 'answered' | 'partial' | 'failed' | 'refused'

type DiscoverWalletActivityParams = {
    /** The seed's KMS id. */
    walletId: string
    chainIds: readonly ChainId[]
    /**
     * Takes the keys a batch derived that no chain found active on its first
     * path, once its probes resolve. The keys of other paths are handed over
     * again when the walk ends. It never gets the key of an account found
     * active on a first path, and a key that a first path reaches at another
     * index waits for the end of the walk.
     */
    onUnusedKeys?: (keyPairIds: string[]) => Promise<void>
    /** Called each time a chain's activity probe resolves, so a caller can tell "nothing active" from "nothing answered". */
    onProbeAnswered?: () => void
    /** The indexes the wallet already holds; the walk always reaches past them. */
    heldIndexes?: readonly HdIndex[]
    /**
     * The seed's in-memory XHD root key. A chain that derives public keys from
     * it is probed without saving a key per index; the caller keeps ownership.
     */
    rootKey?: Uint8Array
    /**
     * Called once per chain for each probed batch it had something to ask in.
     * A batch is asked at most twice, with a pause between: when its probe
     * rejects for a temporary reason, or answers without some addresses, which
     * are then asked alone.
     * A chain still pending when no chain has answered for
     * `CHAIN_PROBE_IDLE_TIMEOUT_MS` is cut `failed` and is not asked again; an
     * idle second ask for left-out addresses settles `partial` instead. A chain
     * whose batch `failed`, or was `refused`, is not probed again for the rest of the
     * walk, and its pending lookups are aborted. A batch still in flight when
     * `signal` aborts settles nothing.
     */
    onProbeSettled?: (chainId: ChainId, outcome: HdProbeOutcome) => void
    /** Called with each batch's indexes once every chain's probe of it resolves. */
    onBatchProbed?: (batch: readonly HdIndex[]) => void
    /**
     * Called with the active indexes the walk keeps, once the gaps confirm
     * them; an index active past a gap is probed but never reported.
     */
    onFound?: (found: readonly ProbedHdIndex[]) => void
    /** Called once with the index limits the walk stopped at, so more accounts may lie past them. */
    onLimitReached?: (limits: HdIndexLimit[]) => void
    /**
     * The limits an earlier walk stopped at, each raised by one more index
     * limit, for a user who asked to keep scanning. The limits already reach
     * past `heldIndexes`, so passing what that walk found continues it. A node
     * reporting every address active hits both, so each step past them costs
     * a keystore derive per EVM index; the user asking for it is the cap.
     */
    extendLimits?: readonly HdIndexLimit[]
    /** Once aborted, no further batch is derived or probed; the walk resolves to what it found. */
    signal?: AbortSignal
}

/**
 * Walks a persisted seed's HD tree on every path of every chain in `chainIds`
 * at once: an index is active when any of them reports activity there. A
 * derivation or a probe that fails reads as inactive on that chain, and
 * `onProbeSettled` says how much of it was answered. Resolves to every index
 * it probed, so the caller can drop the keys it derived for nothing.
 */
export async function discoverWalletActivity({
    walletId,
    chainIds,
    onUnusedKeys,
    onProbeAnswered,
    heldIndexes = [],
    rootKey,
    onProbeSettled,
    onBatchProbed,
    onFound,
    onLimitReached,
    extendLimits = [],
    signal,
}: DiscoverWalletActivityParams): Promise<ProbedHdIndex[]> {
    const { chains: registry } = getProvider()
    const startedAt = Date.now()
    // For the one summary line at the end: where the time went, per chain.
    const answeredBy = new Map<
        ChainId,
        { batches: number; lastAnswerMs: number }
    >()
    // A chain whose batch failed is down for this walk:
    // probing it again would only queue more failing lookups ahead of the
    // chains that answer.
    const failedChains = new Set<ChainId>()
    const retriedBy = new Map<ChainId, number>()
    const unansweredBy = new Map<ChainId, number>()
    const unansweredWarned = new Set<ChainId>()
    const underivedWarned = new Set<ChainId>()
    // One warn per chain: a failing index repeats for every index after it.
    const warnUnderived = (chainId: ChainId, error: unknown): void => {
        if (underivedWarned.has(chainId)) return
        underivedWarned.add(chainId)
        logger.warn('Wallet discovery derivation failed', { chainId, error })
    }
    // Aborted once the walk gives up on a chain, so its queued lookups stop
    // holding slots the healthy chains need, and when the user cancels: the
    // lookups a cancel leaves queued would hold the gate every later walk
    // shares. Aborting here only stops lookups; what marks a chain failed is
    // `cutOutcomes`, which a cancel never writes.
    const chainAborts = new Map<ChainId, AbortController>()
    const chainAbortOf = (chainId: ChainId): AbortController => {
        let abort = chainAborts.get(chainId)
        if (!abort) {
            abort = new AbortController()
            if (signal?.aborted) abort.abort()
            chainAborts.set(chainId, abort)
        }
        return abort
    }
    signal?.addEventListener(
        'abort',
        () => chainAborts.forEach(abort => abort.abort()),
        { once: true },
    )
    // Why the walk gave up on a chain, as its first failing batch saw it. The
    // chain's other batches then fail on the abort itself, which says nothing
    // about whether the backend refused it.
    const cutOutcomes = new Map<ChainId, 'failed' | 'refused'>()
    // Each batch in flight restarts its idle timer whenever any chain answers.
    const idleResets = new Set<() => void>()
    let hasAnyAnswer = false
    const markAnswered = (): void => {
        hasAnyAnswer = true
        idleResets.forEach(reset => reset())
    }
    const withIdleTimeout = <T>(
        chainId: ChainId,
        promise: Promise<T>,
    ): Promise<T> =>
        new Promise<T>((resolve, reject) => {
            let timer: Optional<ReturnType<typeof setTimeout>>
            const reset = () => {
                clearTimeout(timer)
                timer = setTimeout(() => {
                    idleResets.delete(reset)
                    reject(
                        new Error(
                            `Wallet discovery probe of ${chainId} heard nothing for ${CHAIN_PROBE_IDLE_TIMEOUT_MS}ms`,
                        ),
                    )
                }, CHAIN_PROBE_IDLE_TIMEOUT_MS)
            }
            idleResets.add(reset)
            if (hasAnyAnswer) reset()
            promise.then(resolve, reject).finally(() => {
                clearTimeout(timer)
                idleResets.delete(reset)
            })
        })
    // Filled as each key is derived, so a batch that fails later still reports
    // the keys it saved and the caller can drop them.
    const probed = new Map<string, ProbedHdIndex>()
    const probedAt = (index: HdIndex): ProbedHdIndex => {
        const key = hdPathKey(index)
        let entry = probed.get(key)
        if (!entry) {
            entry = { index, derived: {}, active: {} }
            probed.set(key, entry)
        }
        return entry
    }
    // The keys of other paths. Nothing else records them, so they go once more
    // at the end: a batch that threw never dropped them, and a removal can fail.
    const otherPathKeyIds = new Set<string>()
    // The keys of accounts found active on a first path. An extra path can get
    // one back, so every handover leaves them out.
    const activeKeyIds = new Set<string>()
    // Batches run in parallel, so one can drop a key before the batch of another
    // index finds it active on a first path. These wait for the end instead.
    const deferredKeyIds = new Set<string>()
    const firstPaths = [
        ...new Set(chainIds.flatMap(chainId => hdPathsOf(chainId).slice(0, 1))),
    ]
    const isOnFirstPathElsewhere = (
        template: HdPathTemplate,
        index: HdIndex,
    ): boolean => {
        const path = buildHdPath(template, index)
        return firstPaths.some(firstPath => {
            const reached = findHdPathIndex(path, firstPath)
            return (
                reached !== undefined && hdPathKey(reached) !== hdPathKey(index)
            )
        })
    }
    // Deriving saves the private key, and chains of a family sharing a scheme
    // derive the same key at an index: derive it once and build each chain's
    // address from it. Not on an extra path, which one chain may derive and
    // another reject, so there each chain asks for its own.
    const keys = new Map<string, Promise<Optional<DerivedKey>>>()
    const keyFailures = new Map<string, unknown>()

    const keyAt = async (
        chainId: ChainId,
        template: HdPathTemplate,
        index: HdIndex,
        opts: DeriveOpts,
    ): Promise<Optional<DerivedKey>> => {
        const { family } = registry.get(chainId).descriptor
        const { account, keyIndex } = index
        const id = [
            family,
            signingSchemeKey(opts.scheme),
            buildHdPath(template, index),
            opts.hdPath ? chainId : 'first',
        ].join(':')
        let key = keys.get(id)
        if (!key) {
            key = keyDerivations
                .get(chainId)
                .deriveAccount(kmsCore, walletId, account, keyIndex, opts)
                .then(
                    ({ keyPairId, publicKey }) => ({ keyPairId, publicKey }),
                    (error: unknown) => {
                        keyFailures.set(id, error)
                        return undefined
                    },
                )
            keys.set(id, key)
        }
        const derived = await key
        if (!derived) warnUnderived(chainId, keyFailures.get(id))
        return derived
    }

    // Keystore saves are slow on device, so a chain that can derive in memory
    // never goes through one; only the keys the caller adds get saved.
    const getters = new Map<ChainId, Optional<GetPublicKey>>()
    const inMemoryGetter = (chainId: ChainId): Optional<GetPublicKey> => {
        if (!rootKey) return undefined
        if (!getters.has(chainId)) {
            getters.set(
                chainId,
                accountsChainAdapters
                    .get(chainId)
                    .createPublicKeyGetter?.(rootKey),
            )
        }
        return getters.get(chainId)
    }

    const deriveOn = async (
        scope: ChainScope,
        indices: readonly HdIndex[],
    ): Promise<PathQuery[]> => {
        const { chainId, networkId } = scope
        const paths = hdPathsOf(chainId)
        const queries: PathQuery[] = []
        if (paths.length === 0) return queries
        const codec = addressCodecs.get(chainId)
        for (const [position, index] of indices.entries()) {
            for (const [pathIndex, hdPath] of paths.entries()) {
                if (!hdPathHolds(hdPath, index)) continue
                const isFirstPath = pathIndex === 0
                const { scheme } = hdPath
                const opts: DeriveOpts = isFirstPath
                    ? { scheme, networkId }
                    : { scheme, networkId, hdPath }
                const query = (entry: Optional<ChainAccount>): void => {
                    queries.push({ position, hdPath, isFirstPath, entry })
                    if (entry && isFirstPath) {
                        probedAt(index).derived[chainId] = entry
                    }
                }
                // An in-memory root only derives the chain's first path.
                const getPublicKey = isFirstPath
                    ? inMemoryGetter(chainId)
                    : undefined
                if (getPublicKey) {
                    const publicKey = await getPublicKey(index).catch(
                        (error: unknown) => {
                            warnUnderived(chainId, error)
                            return undefined
                        },
                    )
                    query(
                        publicKey && {
                            address: codec.fromPublicKey(publicKey, opts),
                        },
                    )
                    continue
                }
                const key = await keyAt(chainId, hdPath, index, opts)
                if (key && !isFirstPath) otherPathKeyIds.add(key.keyPairId)
                if (key && isOnFirstPathElsewhere(hdPath, index)) {
                    deferredKeyIds.add(key.keyPairId)
                }
                query(
                    key && {
                        address: codec.fromPublicKey(key.publicKey, opts),
                        keyPairId: key.keyPairId,
                    },
                )
            }
        }
        return queries
    }

    /** Resolves to the queries whose address has activity. */
    const probeChain = async (
        scope: ChainScope,
        queries: readonly PathQuery[],
    ): Promise<PathQuery[]> => {
        const { chainId } = scope
        const addresses = queries.flatMap(({ entry }) =>
            entry ? [entry.address] : [],
        )
        if (addresses.length === 0) {
            onProbeSettled?.(chainId, 'failed')
            return []
        }
        const chainAbort = chainAbortOf(chainId)
        const check = async (asked: string[]) =>
            accountsChainAdapters
                .get(chainId)
                .checkActivity(asked, scope, chainAbort.signal)
        const isStopped = (): boolean =>
            signal?.aborted === true || chainAbort.signal.aborted
        let asks = 1
        const pauseBeforeSecondAsk = async (): Promise<void> => {
            asks = 2
            retriedBy.set(chainId, (retriedBy.get(chainId) ?? 0) + 1)
            await deferToNextCycle(PROBE_RETRY_DELAY_MS)
        }
        // A refusal or another 4xx would only fail again, and a batch that
        // stayed silent past the idle window is cut for good: neither is re-asked.
        const ask = async (): Promise<Map<string, boolean>> => {
            let first: Map<string, boolean>
            try {
                first = await withIdleTimeout(chainId, check(addresses))
            } catch (error) {
                if (!isTemporaryProbeFailure(error) || isStopped()) throw error
                await pauseBeforeSecondAsk()
                // A batch that cut the chain meanwhile already decided its outcome.
                if (isStopped()) throw error
                const retried = await withIdleTimeout(chainId, check(addresses))
                markAnswered()
                return retried
            }
            markAnswered()
            const missing = addresses.filter(address => !first.has(address))
            if (missing.length === 0) return first
            if (signal?.aborted) throw new Error('Wallet discovery cancelled')
            if (isStopped()) return first
            await pauseBeforeSecondAsk()
            // A cancel settles nothing; a chain another batch cut already
            // decided its outcome, and what this batch has is still an answer.
            if (signal?.aborted) throw new Error('Wallet discovery cancelled')
            if (isStopped()) return first
            try {
                const second = await withIdleTimeout(chainId, check(missing))
                markAnswered()
                return new Map([...first, ...second])
            } catch (error) {
                if (isChainRefusedError(error) || signal?.aborted) throw error
                return first
            }
        }
        let activity: Map<string, boolean>
        try {
            activity = await ask()
            const answered = answeredBy.get(chainId) ?? {
                batches: 0,
                lastAnswerMs: 0,
            }
            answered.batches += 1
            answered.lastAnswerMs = Date.now() - startedAt
            answeredBy.set(chainId, answered)
        } catch (error) {
            // A cancel leaves batches in flight, and their idle timers still
            // fire: that is the user stopping the walk, not a chain failing.
            if (signal?.aborted) return []
            const cutOutcome =
                cutOutcomes.get(chainId) ??
                (isChainRefusedError(error) ? 'refused' : 'failed')
            cutOutcomes.set(chainId, cutOutcome)
            chainAbort.abort()
            const isRefused = cutOutcome === 'refused'
            if (!failedChains.has(chainId)) {
                failedChains.add(chainId)
                if (isRefused) {
                    logger.info(
                        'Wallet discovery chain not enabled on the backend',
                        { chainId },
                    )
                } else {
                    logger.warn('Wallet discovery probe failed', {
                        chainId,
                        error,
                        asks,
                    })
                }
            }
            onProbeSettled?.(chainId, isRefused ? 'refused' : 'failed')
            return []
        }
        // Another batch got the refusal while this one was still in flight:
        // what it saw failed on the abort, so it is no answer from the chain.
        if (cutOutcomes.get(chainId) === 'refused') {
            onProbeSettled?.(chainId, 'refused')
            return []
        }
        onProbeAnswered?.()
        const unanswered = addresses.filter(
            address => !activity.has(address),
        ).length
        if (unanswered > 0) {
            unansweredBy.set(chainId, (unansweredBy.get(chainId) ?? 0) + 1)
            if (!unansweredWarned.has(chainId)) {
                unansweredWarned.add(chainId)
                logger.warn(
                    'Wallet discovery probe left addresses unanswered',
                    {
                        chainId,
                        unanswered,
                    },
                )
            }
        }
        const isComplete =
            addresses.length === queries.length && unanswered === 0
        onProbeSettled?.(chainId, isComplete ? 'answered' : 'partial')
        return queries.filter(
            ({ entry }) => entry && activity.get(entry.address) === true,
        )
    }

    const probe: HdBatchProbe = async indices => {
        // Batches already queued behind an abort would each still derive and
        // probe on every chain.
        if (signal?.aborted) return indices.map(() => false)
        const queriedPerChain: { scope: ChainScope; queries: PathQuery[] }[] =
            []
        for (const chainId of chainIds) {
            if (failedChains.has(chainId)) continue
            const scope = {
                chainId,
                networkId: selectChainNetworkId(
                    useNetworkStore.getState(),
                    chainId,
                ),
            }
            const queries = await deriveOn(scope, indices)
            // Nothing to ask settles nothing: no path of the chain holds
            // these positions.
            if (queries.length > 0) queriedPerChain.push({ scope, queries })
        }
        const activePerChain = await Promise.all(
            queriedPerChain.map(async ({ scope, queries }) => ({
                chainId: scope.chainId,
                activeQueries: await probeChain(scope, queries),
            })),
        )
        for (const { chainId, activeQueries } of activePerChain) {
            for (const {
                position,
                hdPath,
                isFirstPath,
                entry,
            } of activeQueries) {
                const found = probedAt(indices[position]!)
                if (isFirstPath) {
                    found.active[chainId] = entry
                    // One derived in memory has no id until an account takes it.
                    activeKeyIds.add(
                        entry!.keyPairId ??
                            accountsChainAdapters
                                .get(chainId)
                                .hdKeyPairId(walletId, indices[position]!),
                    )
                    continue
                }
                found.activeOnOtherPaths = [
                    ...(found.activeOnOtherPaths ?? []),
                    { chainId, hdPath, address: entry!.address },
                ]
            }
        }
        // Nothing saves an account on another path, so its key goes even when
        // the path is active.
        const otherPathQueries = queriedPerChain.flatMap(({ queries }) =>
            queries.filter(query => !query.isFirstPath),
        )
        const unused = new Set<string>()
        const results = indices.map((index, position) => {
            const found = probedAt(index)
            const derivedHere = [
                ...Object.values(found.derived),
                ...otherPathQueries
                    .filter(query => query.position === position)
                    .map(query => query.entry),
            ]
            for (const entry of derivedHere) {
                const keyPairId = entry?.keyPairId
                if (
                    keyPairId !== undefined &&
                    !activeKeyIds.has(keyPairId) &&
                    !deferredKeyIds.has(keyPairId)
                ) {
                    unused.add(keyPairId)
                }
            }
            return (
                Object.keys(found.active).length > 0 ||
                found.activeOnOtherPaths !== undefined
            )
        })
        // Every derive saves a private key, and the walk runs unawaited: an app
        // killed before it ends would leave them in secure storage for good.
        // Dropping each batch's unused keys here narrows that to the active
        // ones, which live only until the walk stores their accounts, and the
        // deferred ones, which go when it ends.
        if (onUnusedKeys && unused.size > 0) {
            await onUnusedKeys([...unused]).catch(() => undefined)
        }
        onBatchProbed?.(indices)
        return results
    }

    const walked = new Set(
        (
            await walkHdTree({
                probe,
                paths: chainIds.flatMap(hdPathsOf),
                isBounded: true,
                extendLimits,
                heldIndexes,
                signal,
                // Activity on another path keeps the gap open but offers no
                // account.
                onFound: indices => {
                    const found = indices
                        .map(probedAt)
                        .filter(({ active }) => Object.keys(active).length > 0)
                    if (found.length > 0) onFound?.(found)
                },
                onLimitReached,
            })
        ).map(hdPathKey),
    )
    const leftover = [
        ...new Set([...otherPathKeyIds, ...deferredKeyIds]),
    ].filter(keyPairId => !activeKeyIds.has(keyPairId))
    if (onUnusedKeys && leftover.length > 0) {
        await onUnusedKeys(leftover).catch(() => undefined)
    }

    logger.info('Wallet discovery walk timings', {
        totalMs: Date.now() - startedAt,
        probedIndexes: probed.size,
        chains: Object.fromEntries(answeredBy),
        cutChains: Object.fromEntries(cutOutcomes),
        retriedChains: Object.fromEntries(retriedBy),
        unansweredChains: Object.fromEntries(unansweredBy),
    })

    return [...probed.values()]
        .map(entry => {
            if (walked.has(hdPathKey(entry.index))) return entry
            const { activeOnOtherPaths: _, ...rest } = entry
            return { ...rest, active: {} }
        })
        .sort((a, b) => byPath(a.index, b.index))
}
