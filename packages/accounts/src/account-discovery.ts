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
    toScopeKey,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { mapWithConcurrency } from '@perawallet/wallet-core-shared'
import type {
    AccountChains,
    HdIndex,
    HdIndexLimit,
    LocalAccount,
    WalletAccount,
    WalletCandidates,
    WalletDiscoveryProgress,
} from './models'
import {
    buildAccount,
    hdIndexOf,
    hdPathsOf,
    isEnabledByDefault,
    preferDefaultChain,
    withEnablement,
} from './credentials'
import { createWalletDiscoveryTracker } from './discovery-progress'
import { recordAuthorities } from './store/recordAuthority'
import {
    accountsChainAdapters,
    fetchDelegatedAddresses,
    hdDeriveOpts,
    type GetPublicKey,
} from './chain-adapter'
import {
    discoverWalletActivity,
    hdPathKey,
    walkHdTree,
    type HdBatchProbe,
    type ProbedHdIndex,
} from './hd-walk'
import { HdAccountsUnsupportedError } from './errors'

type DiscoverAccountsParams = {
    scope: ChainScope
    getPublicKey: GetPublicKey
    walletKeyId: string
    /** Once aborted, no further batch is probed. */
    signal?: AbortSignal
}

export async function discoverAccounts({
    scope,
    getPublicKey,
    walletKeyId,
    signal,
}: DiscoverAccountsParams): Promise<LocalAccount[]> {
    const [hdPath] = hdPathsOf(scope.chainId)
    if (!hdPath) throw new HdAccountsUnsupportedError(scope.chainId)
    const adapter = accountsChainAdapters.get(scope.chainId)
    const codec = addressCodecs.get(scope.chainId)
    const deriveOpts = hdDeriveOpts(scope)
    const addressOf = (account: WalletAccount) =>
        account.chains[scope.chainId]?.address ?? ''
    const built = new Map<string, LocalAccount>()
    let hasProbeResolved = false

    const probe: HdBatchProbe = async indices => {
        const accounts: LocalAccount[] = []
        for (const hd of indices) {
            const address = codec.fromPublicKey(
                await getPublicKey(hd),
                deriveOpts,
            )
            const account = buildAccount({
                custody: { kind: 'local', seed: 'bip39', hd },
                chainId: adapter.chainId,
                chains: {
                    [adapter.chainId]: {
                        address,
                        keyPairId: adapter.hdKeyPairId(walletKeyId, hd),
                    },
                },
            })
            built.set(hdPathKey(hd), account)
            accounts.push(account)
        }
        const activity = await adapter.checkActivity(
            accounts.map(addressOf),
            scope,
            signal,
        )
        hasProbeResolved = true
        return accounts.map(
            account => activity.get(addressOf(account)) ?? false,
        )
    }

    const active = await walkHdTree({ probe, paths: [hdPath], signal })

    // With no probe answered, "no activity" is unknown, not empty: return
    // nothing so the caller fails rather than offering 0/0 as the whole seed.
    if (!hasProbeResolved) return []
    if (active.length === 0) {
        const zeroAccount = built.get(hdPathKey({ account: 0, keyIndex: 0 }))
        return zeroAccount ? [zeroAccount] : []
    }

    return active.map(index => built.get(hdPathKey(index))!)
}

type DiscoverWalletCandidatesParams = {
    walletKeyId: string
    chainIds: readonly ChainId[]
    /** The in-memory XHD root; the caller keeps ownership. */
    rootKey?: Uint8Array
    onUnusedKeys?: (keyPairIds: string[]) => Promise<void>
    /** Once aborted, no further batch is probed; the walk resolves to what it found. */
    signal?: AbortSignal
    onProgress?: (progress: WalletDiscoveryProgress) => void
    /** True for an active index the wallet already holds, which isn't counted as found. */
    isHeld?: (found: ProbedHdIndex) => boolean
    /** Indexes known active, e.g. an earlier search's; the walk reaches past them. */
    heldIndexes?: readonly HdIndex[]
    /** The limits an earlier walk stopped at; each goes one more index limit past `heldIndexes`. */
    extendLimits?: readonly HdIndexLimit[]
}

/**
 * Walks the seed on every chain in `chainIds` at once and returns one unsaved
 * account per index active on any of them, by path: the 0/0 account alone when
 * none is. Each carries an entry on every default chain plus every chain it is
 * active on. `walletKeyId` must already be in the keystore when a chain in
 * `chainIds` has no in-memory public-key getter. No accounts when no probe
 * answered, as "no activity" is unknown then. `failedChainIds` names the
 * chains that couldn't be checked, so a slow or down chain never blocks the
 * rest.
 */
export async function discoverWalletCandidates({
    walletKeyId,
    chainIds,
    rootKey,
    onUnusedKeys,
    signal,
    onProgress,
    isHeld = () => false,
    heldIndexes,
    extendLimits,
}: DiscoverWalletCandidatesParams): Promise<WalletCandidates> {
    let hasProbeAnswered = false
    let reachedLimits: HdIndexLimit[] = []
    const tracker = createWalletDiscoveryTracker({
        chainIds,
        onProgress,
        isHeld,
    })
    const probed = await discoverWalletActivity({
        walletId: walletKeyId,
        chainIds,
        rootKey,
        onUnusedKeys,
        signal,
        onProbeAnswered: () => {
            hasProbeAnswered = true
        },
        onProbeSettled: tracker.onProbeSettled,
        onBatchProbed: tracker.onBatchProbed,
        onFound: tracker.onFound,
        onLimitReached: limits => {
            reachedLimits = limits
        },
        heldIndexes,
        extendLimits,
    })
    const failedChainIds = tracker.failedChainIds(signal?.aborted === true)
    if (!hasProbeAnswered) return { accounts: [], failedChainIds }

    const isActive = ({ active }: ProbedHdIndex) =>
        Object.keys(active).length > 0
    const origin = (entry: ProbedHdIndex) =>
        entry.index.account === 0 && entry.index.keyIndex === 0
    const isOriginFallback = !probed.some(isActive)
    const selected = isOriginFallback
        ? probed.filter(origin)
        : probed.filter(isActive)

    const accounts = selected.flatMap(({ index, derived, active }) => {
        const chains: AccountChains = {}
        for (const chainId of chainIds) {
            const activeEntry = active[chainId]
            const derivedEntry = derived[chainId]
            const entry =
                activeEntry ??
                (isEnabledByDefault(chainId) ? derivedEntry : undefined)
            if (!entry) continue
            const keyed = {
                address: entry.address,
                keyPairId: accountsChainAdapters
                    .get(chainId)
                    .hdKeyPairId(walletKeyId, index),
            }
            chains[chainId] = activeEntry
                ? withEnablement(keyed, 'discovery')
                : keyed
        }
        const chainId = preferDefaultChain(Object.keys(chains) as ChainId[])
        if (chainId === undefined) return []
        return [
            buildAccount({
                custody: { kind: 'local', seed: 'bip39', hd: index },
                chainId,
                chains,
            }),
        ]
    })
    return { accounts, failedChainIds, isOriginFallback, reachedLimits }
}

/**
 * True when wallet discovery found every account active on some chain and
 * holding an entry on `chainId` that discovery did not find active, so a lookup
 * that only matters for accounts with history on that chain can be skipped. An
 * account discovery did not stamp, or one with no entry on `chainId` (another
 * account already holds that address), counts as unknown and keeps the lookup.
 */
export const isFoundActiveOnlyElsewhere = (
    accounts: readonly WalletAccount[],
    chainId: ChainId,
): boolean =>
    accounts.length > 0 &&
    accounts.every(account => {
        const entry = account.chains[chainId]
        return (
            entry !== undefined &&
            entry.enabledBy !== 'discovery' &&
            Object.values(account.chains).some(
                chain => chain?.enabledBy === 'discovery',
            )
        )
    })

/**
 * A retry adds to the walk before it, so one that hears from fewer chains drops
 * no account found active: an index keeps every chain either walk read, and a
 * chain counts as checked once either walk heard from it.
 */
export const mergeWalletCandidates = (
    previous: WalletCandidates,
    next: WalletCandidates,
): WalletCandidates => {
    const hasActivity = ({ accounts, isOriginFallback }: WalletCandidates) =>
        accounts.length > 0 && !isOriginFallback
    // The first account offered for want of activity goes once either walk
    // finds some, as a single walk that found it would not offer it.
    const kept = [
        ...(previous.isOriginFallback && hasActivity(next)
            ? []
            : previous.accounts),
        ...(next.isOriginFallback && hasActivity(previous)
            ? []
            : next.accounts),
    ]
    // A failed check leaves a chain's entry without the proof of activity.
    const foundActive = ({ chains }: LocalAccount): AccountChains =>
        Object.fromEntries(
            Object.entries(chains).filter(
                ([, entry]) => entry?.enabledBy === 'discovery',
            ),
        )
    const byIndex = new Map<string, LocalAccount>()
    const unindexed: LocalAccount[] = []
    for (const account of kept) {
        const index = hdIndexOf(account)
        if (!index) {
            unindexed.push(account)
            continue
        }
        const key = hdPathKey(index)
        const earlier = byIndex.get(key)
        byIndex.set(
            key,
            earlier
                ? {
                      ...account,
                      chains: {
                          ...earlier.chains,
                          ...account.chains,
                          ...foundActive(earlier),
                      },
                  }
                : account,
        )
    }
    const accounts = [...byIndex.values()].sort((a, b) => {
        const left = hdIndexOf(a)!
        const right = hdIndexOf(b)!
        return left.account - right.account || left.keyIndex - right.keyIndex
    })
    return {
        accounts: [...accounts, ...unindexed],
        failedChainIds: previous.failedChainIds.filter(chainId =>
            next.failedChainIds.includes(chainId),
        ),
        isOriginFallback:
            kept.length > 0 && !hasActivity(previous) && !hasActivity(next),
        // The later walk reached at least as far, unless a network failed in
        // it: one holding the activity then reads as unused, and the gap
        // closes short of the limit the earlier walk stopped at.
        reachedLimits:
            next.failedChainIds.length > 0 &&
            (previous.reachedLimits?.length ?? 0) > 0
                ? [
                      ...new Set([
                          ...(previous.reachedLimits ?? []),
                          ...(next.reachedLimits ?? []),
                      ]),
                  ].sort()
                : next.reachedLimits,
    }
}

type DiscoverDelegatedAccountsParams = {
    /**
     * Authority addresses to scan: every on-chain account whose authority is
     * one of these is returned as a watch-account candidate labeled with it.
     */
    accountAddresses: string[]
    scope: ChainScope
}

// A rescan passes every address on the seed, and each scan may follow several
// pages, so they run a few at a time rather than all at once.
const DELEGATION_SCAN_CONCURRENCY = 4

/**
 * Address-driven: every caller passes the authorities to scan. Rejects with
 * the first failure once every scan settles, so a lost answer never reads as
 * "nothing delegated".
 */
export async function discoverDelegatedAccounts({
    accountAddresses,
    scope,
}: DiscoverDelegatedAccountsParams): Promise<WalletAccount[]> {
    const { chainId } = scope

    const results = await mapWithConcurrency(
        accountAddresses,
        DELEGATION_SCAN_CONCURRENCY,
        async address => {
            const delegatedAddresses = await fetchDelegatedAddresses(
                address,
                scope,
            )

            await recordAuthorities({
                [toScopeKey(scope)]: Object.fromEntries(
                    delegatedAddresses.map(delegatedAddress => [
                        delegatedAddress,
                        address,
                    ]),
                ),
            })

            return delegatedAddresses.map((delegatedAddress): WalletAccount => {
                return buildAccount({
                    custody: { kind: 'watch' },
                    chainId,
                    chains: { [chainId]: { address: delegatedAddress } },
                })
            })
        },
    )

    return results.flatMap(result => {
        if (result.status === 'rejected') throw result.reason
        return result.value
    })
}
