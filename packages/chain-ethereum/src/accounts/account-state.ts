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

import { Decimal } from 'decimal.js'
import {
    getAddress,
    InvalidAddressError,
    isAddress,
    type Address,
    type PublicClient,
} from 'viem'
import type {
    AccountChainState,
    ChainContext,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    getAccountHeldAssets,
    type AccountChangeSignal,
    type AccountsChainAdapter,
    type AccountStateSnapshot,
    useHeldListedTokensStore,
    type UnrefreshedHoldings,
    type UnrefreshedHoldingsPart,
} from '@perawallet/wallet-core-accounts'
import { upsertAssets } from '@perawallet/wallet-core-assets'
import {
    openDatabaseSession,
    type DatabaseSession,
} from '@perawallet/wallet-core-database'
import {
    createIntegrityHolds,
    isChainRefusedError,
    isIntegrityRequiredError,
    isPeraNetworkError,
    isPeraServiceUnavailableError,
    logger,
    PeraServiceUnavailableError,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { EvmChainId } from '@perawallet/wallet-core-chain-contract'
import type { EvmChain } from '../chains/types'
import {
    ASSETS_SERVICE,
    NFTS_SERVICE,
    type NftHoldingsListing,
} from '../assets/api/endpoints'
import {
    cachedWhitelist,
    listedTokenIds,
    type ListedTokenIds,
    type ListedTokens,
} from '../assets/api/whitelist-cache'
import { isEvmNftAssetId } from '../blockchain/utils/caip19'
import { createEvmClient } from '../blockchain/utils/createEvmClient'
import { readBalances, type HolderBalances } from '../blockchain/utils/erc20'
import { isNodeReply } from '../blockchain/utils/nodeVerdict'
import {
    BLOCK_FOLLOWING_SERVICE,
    fetchShouldRefresh,
    type ShouldRefreshResponse,
} from './endpoints'
import { HISTORY_SERVICE } from '../history/api/endpoints'
import { createEvmActivityCheck, readNativeFootprint } from './activity'
import { readNftHoldings, type NftHoldingsRead } from './nft-holdings'
import {
    createTokenSightings,
    scanReceivedTokens,
    sharedHistoryScanBudget,
    TOKEN_SCAN_INTERVAL_MS,
    type HistoryScanBudget,
    type ScanResume,
    type TokenSightings,
} from './token-detection'

export type EthereumAccountStateOps = Required<
    Pick<
        AccountsChainAdapter,
        | 'fetchAccountState'
        | 'accountExists'
        | 'checkActivity'
        | 'fetchChangeSignal'
    >
> & { readonly chainId: EvmChainId }

// Reads arriving within this window share one block and one Multicall3 pass.
// The syncer awaits a database read before each account, so its reads for one
// scope land a few milliseconds apart rather than in the same tick.
const ACCOUNT_READ_WINDOW_MS = 10

type TokenListRead = Extract<AccountChainState, { family: 'evm' }>['tokenList']

type PendingRead = {
    address: string
    addedTokenIds: readonly string[]
    /** End of the account's last finished received-token scan; undefined before one. */
    tokenScanBlock: Optional<number>
    /** As the last sync stored it. */
    tokenList: TokenListRead
    /** The syncer persists this read, so it may start a received-token scan. */
    isPersisted: boolean
    /** The account has no stored chain state yet. */
    isFirstSync: boolean
    /** The user asked for this read, so the backend's caches are skipped. */
    isUserRefresh: boolean
    session: DatabaseSession
    resolve: (snapshot: AccountStateSnapshot) => void
    reject: (error: unknown) => void
}

// Undefined when the scope has no NFT service: nothing was read.
type NftRead = Optional<PromiseSettledResult<NftHoldingsRead>>

/**
 * Stored rows this read had no source for: a scope without the token list
 * can't say which tokens an account holds beyond the ones the user added, and
 * one without the NFT service (or whose NFT read failed) can't list its NFTs.
 * Kept as they are, so a Pera backend that is off doesn't empty the account.
 */
// One entry per account on a scope: the accounts whose read skipped what only
// the token list gives, and the received-token scans' state.
const backfillKey = (scope: ChainScope, address: string): string =>
    `${scope.chainId}/${scope.networkId}/${address.toLowerCase()}`

// A genuine failure outranks a service the scope never had.
const mergeMisses = (
    missed: readonly UnrefreshedHoldingsPart[],
): Optional<UnrefreshedHoldingsPart> => {
    const cause =
        missed.find(m => !isPeraServiceUnavailableError(m.error)) ?? missed[0]
    return cause
        ? {
              includes: assetId => missed.some(m => m.includes(assetId)),
              error: cause.error,
          }
        : undefined
}

const unrefreshedOf = (
    scope: ChainScope,
    services: ReadonlySet<string>,
    nativeAssetId: string,
    readTokenIds: ReadonlySet<string>,
    nfts: NftRead,
    storedReadError: Optional<unknown>,
    tokenListError: Optional<unknown>,
    unreadTokens: ReadonlyMap<string, unknown>,
    unansweredTokens: ReadonlyMap<string, unknown>,
): Optional<UnrefreshedHoldings> => {
    const missedTokens: UnrefreshedHoldingsPart[] = []
    const missedNfts: UnrefreshedHoldingsPart[] = []
    const quietlyKept: UnrefreshedHoldingsPart[] = []
    // A failed call says nothing about the balance, so the row stays as it is.
    // The node answered and refused it, so the failure is that contract's and
    // every read repeats it: it must not hold the account stale.
    if (unreadTokens.size > 0) {
        quietlyKept.push({
            includes: assetId =>
                isAddress(assetId) && unreadTokens.has(getAddress(assetId)),
            error: unreadTokens.values().next().value,
        })
    }
    if (unansweredTokens.size > 0) {
        missedTokens.push({
            includes: assetId =>
                isAddress(assetId) && unansweredTokens.has(getAddress(assetId)),
            error: unansweredTokens.values().next().value,
        })
    }
    // Without the stored ids, a token held off the list was not read at all.
    if (storedReadError !== undefined) {
        missedTokens.push({
            includes: assetId =>
                assetId !== nativeAssetId &&
                !isEvmNftAssetId(assetId) &&
                !readTokenIds.has(
                    isAddress(assetId) ? getAddress(assetId) : assetId,
                ),
            error: storedReadError,
        })
    }
    if (tokenListError !== undefined) {
        missedTokens.push({
            includes: assetId =>
                assetId !== nativeAssetId &&
                !isEvmNftAssetId(assetId) &&
                !readTokenIds.has(
                    isAddress(assetId) ? getAddress(assetId) : assetId,
                ),
            error: tokenListError,
        })
    }
    if (!services.has(NFTS_SERVICE)) {
        missedNfts.push({
            includes: isEvmNftAssetId,
            error: new PeraServiceUnavailableError(scope, NFTS_SERVICE),
        })
    } else if (nfts?.status === 'rejected') {
        // A failed NFT read keeps the stored NFTs rather than emptying the
        // gallery; ERC-20 rows still follow this read.
        missedNfts.push({ includes: isEvmNftAssetId, error: nfts.reason })
    } else if (nfts?.status === 'fulfilled' && nfts.value.listing.isTruncated) {
        // Past the page cap every read stops at the same place, so the NFTs it
        // didn't reach stay as stored without marking the gallery stale.
        quietlyKept.push({
            includes: isEvmNftAssetId,
            error: new Error('NFT holdings ran past the page cap'),
        })
    }
    const fungibles = mergeMisses(missedTokens)
    const collectibles = mergeMisses(missedNfts)
    const all = mergeMisses([...missedTokens, ...missedNfts, ...quietlyKept])
    return (
        all && {
            ...all,
            ...(fungibles && { fungibles }),
            ...(collectibles && { collectibles }),
        }
    )
}

// Once read, always read. A network that offers no list has nothing more to
// read, but owes a pass if it ever offers one.
const tokenListReadAfter = (
    prior: TokenListRead,
    isWholeListRead: boolean,
    hasList: boolean,
): TokenListRead => {
    if (isWholeListRead || prior === 'read') return 'read'
    return hasList ? undefined : 'unavailable'
}

type StoredTokenIds = { ids: string[]; error: Optional<unknown> }

// The stored rows are the record of tokens held off the list (detected ones)
// and, without the token list, of every token; they name the contracts the RPC
// can read. A failed read leaves them to `unrefreshedOf`, which keeps them as
// they are.
const storedTokenIdsOf = async (
    scope: ChainScope,
    reads: readonly PendingRead[],
    nativeAssetId: string,
): Promise<StoredTokenIds> => {
    try {
        const held = await getAccountHeldAssets({
            sources: reads.map(({ address }) => ({ address, scope })),
        })
        return {
            ids: held
                .map(row => row.assetId)
                .filter(id => id !== nativeAssetId && !isEvmNftAssetId(id)),
            error: undefined,
        }
    } catch (error) {
        logger.warn('Stored token ids could not be read; keeping the rows', {
            scope,
            error,
        })
        return { ids: [], error }
    }
}

const toSnapshot = (
    nativeAssetId: string,
    { wei, tokens }: HolderBalances,
    latest: number,
    pending: number,
    blockNumber: bigint,
    nfts: NftRead,
    unrefreshedHoldings: Optional<UnrefreshedHoldings>,
    tokenScanBlock: Optional<number>,
    tokenList: TokenListRead,
): AccountStateSnapshot => {
    const baseUnits = new Decimal(wei.toString())
    const tokenHoldings = [...tokens]
        .filter(([, balance]) => balance > 0n)
        .map(([assetId, balance]) => ({
            assetId,
            amount: new Decimal(balance.toString()),
        }))
    return {
        nativeBalanceBaseUnits: baseUnits,
        chainState: {
            family: 'evm',
            nonce: { latest, pending },
            ...(tokenScanBlock !== undefined && { tokenScanBlock }),
            ...(tokenList !== undefined && { tokenList }),
        },
        holdings: [
            { assetId: nativeAssetId, amount: baseUnits },
            ...tokenHoldings,
            ...(nfts?.status === 'fulfilled' ? nfts.value.holdings : []),
        ],
        observedCursor: Number(blockNumber),
        ...(unrefreshedHoldings && { unrefreshedHoldings }),
    }
}

// The holdings point at these rows, so they're written first; a failed write
// fails every read it carried, as the gallery can't show a holding without
// its metadata.
const persistNftReads = async (
    scope: ChainScope,
    reads: NftRead[],
    session: DatabaseSession,
): Promise<NftRead[]> => {
    const assets = reads.flatMap(read =>
        read?.status === 'fulfilled' ? read.value.assets : [],
    )
    if (assets.length === 0) return reads
    try {
        await session.write(() => upsertAssets({ items: assets, scope }))
        return reads
    } catch (reason) {
        return reads.map(read =>
            read?.status === 'fulfilled'
                ? { status: 'rejected', reason }
                : read,
        )
    }
}

type Detection = {
    now: () => number
    /** When each account's received-token scan last started or was refused by the budget, by `backfillKey`; the budget's line, not this, decides who goes first. */
    lastScanAt: Map<string, number>
    /** End of each account's latest finished scan, by `backfillKey`; a read persists it. */
    scannedBlocks: Map<string, number>
    /** Where each account's unfinished scan carries on, by `backfillKey`; lost on restart, which only re-reads rows. */
    scanResumes: Map<string, ScanResume>
    /** Accounts a finished scan found tokens for that no read has taken up yet. */
    unreadFindings: Set<string>
    sightings: TokenSightings
    budget: HistoryScanBudget
    /** When each account's last pass over the whole token list started, by `backfillKey`. */
    listedPassAt: Map<string, number>
    /** Accounts read with only their held tokens since their last whole-list pass. */
    owedListedPasses: Set<string>
    /** Scopes whose last token-list request the backend refused, as `chainId/networkId`. */
    listRefusedScopes: Set<string>
    /** Each account's last NFT list, by `backfillKey`, answered again while its page one is unchanged. */
    nftListings: Map<string, NftHoldingsListing>
    /** When each account whose NFT read failed is read again, by `backfillKey`. */
    nftRetryAt: Map<string, number>
    /** Accounts' tokens whose balance call failed, as `backfillKey/token`, so each is logged once. */
    reportedUnreadTokens: Set<string>
}

const isScanDue = (detection: Detection, key: string): boolean => {
    const last = detection.lastScanAt.get(key)
    return (
        last === undefined || detection.now() - last >= TOKEN_SCAN_INTERVAL_MS
    )
}

// The whole token list is thousands of balance calls per account, and an
// account that changes every block is read every tick; between passes a read
// covers the tokens the account holds, was added or was seen receiving, and
// the received-token scan finds new ones every TOKEN_SCAN_INTERVAL_MS.
const LISTED_PASS_INTERVAL_MS = 10 * 60_000

// A pass that failed or whose read was rejected: soon enough that a new
// account doesn't wait the whole interval for its tokens, not every tick.
const LISTED_PASS_RETRY_MS = 2 * 60_000

const isListedPassDue = (detection: Detection, key: string): boolean => {
    const last = detection.listedPassAt.get(key)
    return (
        last === undefined || detection.now() - last >= LISTED_PASS_INTERVAL_MS
    )
}

// A read that went without the whole list may have missed a token received
// since; once its pass is due, the next change signal asks for one.
const isListedPassOwed = (detection: Detection, key: string): boolean =>
    detection.owedListedPasses.has(key) && isListedPassDue(detection, key)

// A failed NFT read keeps the stored list, and nothing on chain may come to
// ask for another: a 429 waits out part of the backend's 10-minute window.
const NFT_READ_RETRY_MS = 2 * 60_000

const isNftRetryDue = (detection: Detection, key: string): boolean => {
    const at = detection.nftRetryAt.get(key)
    return at !== undefined && detection.now() >= at
}

const recordNftReads = (
    detection: Detection,
    keys: readonly string[],
    reads: readonly NftRead[],
): void =>
    reads.forEach((read, index) => {
        const key = keys[index]!
        if (read?.status === 'fulfilled') {
            detection.nftListings.set(key, read.value.listing)
            detection.nftRetryAt.delete(key)
        } else if (
            read?.status === 'rejected' &&
            !isPeraServiceUnavailableError(read.reason)
        ) {
            detection.nftRetryAt.set(key, detection.now() + NFT_READ_RETRY_MS)
        }
    })

const latestOf = (a: Optional<number>, b: Optional<number>): Optional<number> =>
    a === undefined || b === undefined ? (a ?? b) : Math.max(a, b)

// Not awaited: a slow history backend must never hold the balance read. What
// the scan finds is recorded as sightings, and `unreadFindings` makes the next
// change signal ask for a read that includes them.
const startScan = (
    chain: EvmChain,
    scope: ChainScope,
    read: PendingRead,
    detection: Detection,
): void => {
    const key = backfillKey(scope, read.address)
    detection.lastScanAt.set(key, detection.now())
    scanReceivedTokens(
        scope,
        chain,
        read.address,
        latestOf(detection.scannedBlocks.get(key), read.tokenScanBlock),
        detection.budget,
        detection.scanResumes.get(key),
    ).then(
        scan => {
            if (scan.resume) detection.scanResumes.set(key, scan.resume)
            else detection.scanResumes.delete(key)
            if (scan.scannedBlock !== undefined) {
                detection.scannedBlocks.set(
                    key,
                    latestOf(
                        detection.scannedBlocks.get(key),
                        scan.scannedBlock,
                    )!,
                )
            }
            const known = detection.sightings.of(scope, read.address).length
            detection.sightings.record(scope, read.address, scan.tokenIds)
            // A token a scan finds again at its end block is not news.
            if (detection.sightings.of(scope, read.address).length > known) {
                detection.unreadFindings.add(key)
            }
        },
        (error: unknown) => {
            // A cursor the backend no longer takes would fail every retry;
            // reading again from the head re-reads rows but skips none.
            detection.scanResumes.delete(key)
            logger.warn('Received-token scan failed; keeping stored tokens', {
                scope,
                error,
            })
        },
    )
}

type WholeListRead = {
    balances: Map<string, HolderBalances>
    /** Every listed token was read, not only the held ones. */
    isWholeList: boolean
    /** Why the pass fell back to the held tokens. */
    error?: unknown
}

type OffListRead = {
    balances: Map<string, Omit<HolderBalances, 'wei'>>
    /** Tokens whose read rejected, by checksummed id, with why. */
    unread: Map<string, unknown>
}

// Tokens off the list are whatever contract sent the address something, so one
// that burns the call's gas must cost only its own balance: the aggregate is
// retried a token at a time. The node being down fails the listed read beside
// this one, so a token still rejecting alone is that token's, and its stored
// row is kept rather than deleted as sold.
const readOffListBalances = async (
    client: PublicClient,
    holders: string[],
    tokenIds: string[],
    blockNumber: bigint,
): Promise<OffListRead> => {
    const result: OffListRead = { balances: new Map(), unread: new Map() }
    if (tokenIds.length === 0) return result
    const take = (read: Map<string, HolderBalances>): void => {
        for (const [holder, { tokens, unread }] of read) {
            const entry = result.balances.get(holder) ?? {
                tokens: new Map<string, bigint>(),
                unread: new Set<string>(),
            }
            tokens.forEach((balance, id) => entry.tokens.set(id, balance))
            unread.forEach(id => entry.unread.add(id))
            result.balances.set(holder, entry)
        }
    }
    try {
        take(await readBalances(client, holders, tokenIds, blockNumber))
        return result
    } catch (error) {
        logger.warn(
            'Off-list token balances unreadable together; retrying one by one',
            { error },
        )
    }
    const each = await Promise.allSettled(
        tokenIds.map(id => readBalances(client, holders, [id], blockNumber)),
    )
    each.forEach((outcome, index) => {
        if (outcome.status === 'fulfilled') take(outcome.value)
        else result.unread.set(tokenIds[index]!, outcome.reason)
    })
    return result
}

/**
 * One block and one balance pass for every read in the batch; a failed block,
 * whitelist or balance read rejects them all, since the syncer replaces
 * holdings and a native-only snapshot would drop every token. Only the nonce
 * reads fail per account. A whitelist the backend refuses (no API key or
 * integrity token) is read as no whitelist for that pass: the stored rows it
 * would have refreshed are kept, and the next pass asks for the list again.
 */
const readBatch = async (
    ctx: ChainContext,
    chain: EvmChain,
    listedTokenIds: ListedTokenIds,
    backfillAccounts: Set<string>,
    detection: Detection,
    scope: ChainScope,
    reads: PendingRead[],
): Promise<void> => {
    const client = createEvmClient(scope, ctx, chain)
    const services = ctx.getPeraBackend(scope).services
    const hasWhitelist = services.has(ASSETS_SERVICE)
    // Reads without the token list skip what only it lists while the change
    // cursor moves on, so each account is backfilled, and its pass is due, once
    // the list is back.
    const owePassesOnListReturn = () =>
        reads.forEach(read => {
            const key = backfillKey(scope, read.address)
            backfillAccounts.add(key)
            detection.listedPassAt.delete(key)
        })
    if (!hasWhitelist) owePassesOnListReturn()
    // Settled per address, so one account's NFT outage never fails another's
    // read, nor its own balances.
    const nftKeys = reads.map(read => backfillKey(scope, read.address))
    reads.forEach((read, index) => {
        if (detection.sightings.takeSend(scope, read.address)) {
            detection.nftListings.delete(nftKeys[index]!)
        }
    })
    const nftReads: Promise<NftRead[]> = services.has(NFTS_SERVICE)
        ? Promise.allSettled(
              reads.map((read, index) =>
                  readNftHoldings(scope, chain, read.address, {
                      forceRefresh: read.isUserRefresh,
                      prior: detection.nftListings.get(nftKeys[index]!),
                      now: detection.now,
                      isFirstSync: read.isFirstSync,
                  }),
              ),
          )
              // The oldest read's: if its session is open, so are the others.
              .then(settled =>
                  persistNftReads(scope, settled, reads[0]!.session),
              )
              .then(settled => {
                  recordNftReads(detection, nftKeys, settled)
                  return settled
              })
        : Promise.resolve(reads.map(() => undefined))
    // Cleared before the sightings are read, so a scan finishing mid-read
    // still asks for another one.
    reads.forEach(read =>
        detection.unreadFindings.delete(backfillKey(scope, read.address)),
    )
    // Started ahead of the node reads, which it needs nothing from: a failing
    // RPC then costs one forced retry per interval, not one per tick. Only the
    // syncer's reads discover tokens; a preview of an address the wallet
    // doesn't hold would spend the history budget for nothing.
    if (services.has(HISTORY_SERVICE)) {
        reads.forEach(read => {
            const key = backfillKey(scope, read.address)
            // No stored state: a first sync, or an account imported again after
            // its rows were removed, so the old scan's end no longer covers it.
            // The throttle stays: a node that keeps failing leaves the account
            // with no stored state, and must not restart the scan every tick.
            if (read.isPersisted && read.isFirstSync) {
                detection.scannedBlocks.delete(key)
                detection.scanResumes.delete(key)
            }
            if (read.isPersisted && isScanDue(detection, key)) {
                startScan(chain, scope, read, detection)
            }
        })
    }
    let listRefusal: unknown
    const [blockNumber, listedIds, stored] = await Promise.all([
        client.getBlockNumber(),
        hasWhitelist
            ? listedTokenIds(scope).catch((error: unknown) => {
                  if (!isRefusedCredential(error)) throw error
                  listRefusal = error
                  return []
              })
            : Promise.resolve<string[]>([]),
        storedTokenIdsOf(scope, reads, chain.nativeAsset.assetId),
    ])
    const isListRead = hasWhitelist && listRefusal === undefined
    const scopeKey = `${scope.chainId}/${scope.networkId}`
    if (isListRead) {
        detection.listRefusedScopes.delete(scopeKey)
    } else if (hasWhitelist) {
        detection.listRefusedScopes.add(scopeKey)
        owePassesOnListReturn()
    }
    const tokenListError: unknown = !hasWhitelist
        ? new PeraServiceUnavailableError(scope, ASSETS_SERVICE)
        : listRefusal
    // Checksummed, so a token named twice is read once; an id that isn't an
    // address is skipped, not thrown.
    // The native coin's mirror contract is the native balance again, never a token.
    const checksummed = (ids: readonly string[]): string[] => [
        ...new Set(
            ids
                .filter(id => isAddress(id))
                .map(id => getAddress(id))
                .filter(id => id !== chain.row.nativeTokenContract),
        ),
    ]
    const listed = checksummed(listedIds)
    const listedSet = new Set(listed)
    // Added, stored and detected tokens: the syncer shows an added one at
    // zero, and stored ids keep a detected token read until its balance is gone.
    const held = checksummed([
        ...stored.ids,
        ...reads.flatMap(read => [
            ...read.addedTokenIds,
            ...detection.sightings.of(scope, read.address),
        ]),
    ])
    const offList = held.filter(id => !listedSet.has(id))
    const heldListed = held.filter(id => listedSet.has(id))
    const readKeys = reads.map(read => backfillKey(scope, read.address))
    // Without the stored ids, held tokens on the list are only known by
    // reading all of it. Per account: one account's pass would otherwise sweep
    // every account read with it.
    const isPassDue = reads.map(
        (read, index) =>
            isListRead &&
            (stored.error !== undefined ||
                read.isFirstSync ||
                isListedPassDue(detection, readKeys[index]!)),
    )
    // Stamped as a retry at the attempt and as a pass once its read resolves,
    // so a failure anywhere in between is retried after LISTED_PASS_RETRY_MS.
    readKeys.forEach((key, index) => {
        if (isPassDue[index]) {
            detection.listedPassAt.set(
                key,
                detection.now() -
                    LISTED_PASS_INTERVAL_MS +
                    LISTED_PASS_RETRY_MS,
            )
        }
    })
    // Taken with the sightings, so a scan finishing mid-read can't persist an
    // end past tokens this read didn't include.
    const scanEnds = reads.map(read =>
        latestOf(
            detection.scannedBlocks.get(backfillKey(scope, read.address)),
            read.tokenScanBlock,
        ),
    )
    const holders = reads.map(read => read.address)
    const passHolders = holders.filter((_, index) => isPassDue[index])
    const heldHolders = holders.filter((_, index) => !isPassDue[index])
    // Only a token the account has a row for, or the user added, is worth
    // keeping through a failed read; a sighted one that keeps failing (a
    // broken contract, a spam airdrop) must not hold the account's refresh in
    // a failed state every tick.
    const keptIds = new Set(
        checksummed([
            ...stored.ids,
            ...reads.flatMap(read => read.addedTokenIds),
        ]),
    )
    // A whole-list pass that fails still leaves the held tokens to read: what
    // it would have added is discovery, and losing that must not fail the
    // account's balances. The node being down fails the second read too.
    const readWholeList = async (): Promise<WholeListRead> => {
        if (passHolders.length === 0) {
            return { balances: new Map(), isWholeList: false }
        }
        try {
            return {
                balances: await readBalances(
                    client,
                    passHolders,
                    listed,
                    blockNumber,
                ),
                isWholeList: true,
            }
        } catch (error) {
            if (heldListed.length === listed.length) throw error
            const balances = await readBalances(
                client,
                passHolders,
                heldListed,
                blockNumber,
            )
            logger.warn(
                'Token list balances unreadable; read the held tokens alone',
                { scope, error },
            )
            // A node that answered and refused (out of gas, a revert) would
            // refuse the same list again, so only a node that couldn't answer
            // keeps the sooner retry.
            if (isNodeReply(error)) {
                passHolders.forEach(holder =>
                    detection.listedPassAt.set(
                        backfillKey(scope, holder),
                        detection.now(),
                    ),
                )
            }
            return { balances, isWholeList: false, error }
        }
    }
    // Issued together, so the batching transport sends the nonce reads and
    // the small aggregates as one request. Pinning to one block keeps
    // balances, nonces and observedCursor from straddling a block boundary.
    const [wholeListRead, heldListedBalances, offListRead, nonces, nfts] =
        await Promise.all([
            readWholeList(),
            heldHolders.length === 0
                ? new Map<string, HolderBalances>()
                : readBalances(client, heldHolders, heldListed, blockNumber),
            readOffListBalances(client, holders, offList, blockNumber),
            Promise.allSettled(
                reads.map(({ address }) =>
                    Promise.all([
                        client.getTransactionCount({
                            address: address as Address,
                            blockNumber,
                        }),
                        client.getTransactionCount({
                            address: address as Address,
                            blockTag: 'pending',
                        }),
                    ]),
                ),
            ),
            nftReads,
        ])
    // A token whose lone retry the node refused (a revert, out of gas) is
    // refused every read; one the node never answered may read next time.
    const refusedKept = new Map<string, unknown>()
    const unansweredKept = new Map<string, unknown>()
    offListRead.unread.forEach((error, id) => {
        if (!keptIds.has(id)) {
            logger.debug('Sighted token unreadable; leaving it out', { id })
        } else if (isNodeReply(error)) {
            refusedKept.set(id, error)
        } else {
            unansweredKept.set(id, error)
        }
    })
    const isWholeList = (index: number): boolean =>
        isPassDue[index]! && wholeListRead.isWholeList
    reads.forEach((read, index) => {
        const nonce = nonces[index]!
        const key = readKeys[index]!
        if (nonce.status === 'rejected') {
            if (isPassDue[index]) detection.owedListedPasses.add(key)
            read.reject(nonce.reason)
            return
        }
        // Cleared by this account's own read with the list, whatever the other
        // accounts or batches of the scope do. One that fell back to its held
        // tokens owes the pass instead, asked for once it is due.
        if (isListRead) {
            backfillAccounts.delete(key)
            if (isWholeList(index)) {
                detection.owedListedPasses.delete(key)
                detection.listedPassAt.set(key, detection.now())
            } else {
                detection.owedListedPasses.add(key)
            }
        }
        const tokenList = tokenListReadAfter(
            read.tokenList,
            isWholeList(index),
            hasWhitelist,
        )
        // Its listed tokens are unknown, not zero, until a pass has read them.
        const neverListedError =
            read.isPersisted && tokenList === undefined
                ? ((isPassDue[index] ? wholeListRead.error : undefined) ??
                  new Error('Token list not read yet'))
                : undefined
        const [latest, pending] = nonce.value
        const holder = (
            isPassDue[index] ? wholeListRead.balances : heldListedBalances
        ).get(getAddress(read.address))!
        // Recorded before the off-list merge, so an airdrop never counts. A
        // preview of an address the wallet doesn't hold records nothing, nor
        // does a read that outlived a wipe.
        if (read.isPersisted && read.session.isOpen()) {
            const heldListedIds = [...holder.tokens]
                .filter(([, balance]) => balance > 0n)
                .map(([id]) => id)
            if (heldListedIds.length > 0) {
                useHeldListedTokensStore.getState().addHeldListedTokens({
                    address: read.address,
                    scope,
                    assetIds: heldListedIds,
                })
            }
        }
        const offList = offListRead.balances.get(getAddress(read.address))
        offList?.tokens.forEach((balance, id) => holder.tokens.set(id, balance))
        const unreadTokens = new Map(refusedKept)
        for (const id of [...holder.unread, ...(offList?.unread ?? [])]) {
            if (keptIds.has(id)) {
                unreadTokens.set(id, new Error(`balanceOf unreadable: ${id}`))
            }
        }
        unreadTokens.forEach((error, id) => {
            const reportKey = `${key}/${id}`
            if (detection.reportedUnreadTokens.has(reportKey)) return
            detection.reportedUnreadTokens.add(reportKey)
            logger.warn('Token balance unreadable; keeping its stored row', {
                chainId: scope.chainId,
                networkId: scope.networkId,
                tokenId: id,
                error,
            })
        })
        read.resolve(
            toSnapshot(
                chain.nativeAsset.assetId,
                holder,
                latest,
                pending,
                blockNumber,
                nfts[index],
                unrefreshedOf(
                    scope,
                    services,
                    chain.nativeAsset.assetId,
                    // A token whose balance call failed is absent here, so its
                    // stored row is kept rather than deleted as sold.
                    new Set(holder.tokens.keys()),
                    nfts[index],
                    stored.error,
                    tokenListError ?? neverListedError,
                    unreadTokens,
                    unansweredKept,
                ),
                scanEnds[index],
                tokenList,
            ),
        )
    })
}

const coalescedAccountReads = (
    ctx: ChainContext,
    chain: EvmChain,
    listedTokenIds: ListedTokenIds,
    backfillAccounts: Set<string>,
    detection: Detection,
    windowMs: number,
): EthereumAccountStateOps['fetchAccountState'] => {
    const batches = new Map<
        string,
        { scope: ChainScope; reads: PendingRead[] }
    >()
    const flush = (key: string) => {
        const batch = batches.get(key)
        batches.delete(key)
        if (!batch) return
        readBatch(
            ctx,
            chain,
            listedTokenIds,
            backfillAccounts,
            detection,
            batch.scope,
            batch.reads,
        ).catch((error: unknown) => {
            batch.reads.forEach(read => read.reject(error))
        })
    }
    return (address, scope, hint) =>
        new Promise<AccountStateSnapshot>((resolve, reject) => {
            // Rejected alone: in the batch, one bad address would fail every
            // read sharing its balance pass.
            if (!isAddress(address)) {
                reject(new InvalidAddressError({ address }))
                return
            }
            const key = `${scope.chainId}/${scope.networkId}`
            let batch = batches.get(key)
            if (!batch) {
                batch = { scope, reads: [] }
                batches.set(key, batch)
                setTimeout(() => flush(key), windowMs)
            }
            batch.reads.push({
                address,
                addedTokenIds: hint.addedTokenIds ?? [],
                isPersisted: hint.isPersisted === true,
                isFirstSync: hint.priorChainState === undefined,
                isUserRefresh: hint.isUserRefresh === true,
                session: openDatabaseSession(),
                tokenScanBlock:
                    hint.priorChainState?.family === 'evm'
                        ? hint.priorChainState.tokenScanBlock
                        : undefined,
                tokenList:
                    hint.priorChainState?.family === 'evm'
                        ? hint.priorChainState.tokenList
                        : undefined,
                resolve,
                reject,
            })
        })
}

// The extension's refusals arrive as IntegrityRequiredError, not as a 401.
const isRefusedCredential = (error: unknown): boolean =>
    isIntegrityRequiredError(error) ||
    (isPeraNetworkError(error) &&
        (error.status === 401 || error.status === 403))

// A full account pass on every block would hammer a public RPC on a fast chain;
// the fallback only runs when block following is down, so a slow refresh is the
// cheaper failure.
const HEAD_FOLLOWING_MIN_INTERVAL_MS = 30_000

const readHeadSignal = async (
    ctx: ChainContext,
    chain: EvmChain,
    scope: ChainScope,
    cursor: Nullable<number>,
): Promise<AccountChangeSignal> => {
    const head = Number(
        await createEvmClient(scope, ctx, chain).getBlockNumber(),
    )
    if (cursor === null) return { changed: true, cursor: head }
    const minBlocks = Math.ceil(
        HEAD_FOLLOWING_MIN_INTERVAL_MS / chain.row.blockTimeMs,
    )
    // The cursor stays put until the gap is due, so it keeps growing; a lagging
    // node's head behind the cursor lands here too and never moves it back.
    if (head - cursor < minBlocks) return { changed: false, cursor }
    return { changed: true, cursor: head }
}

const fetchChangeSignal = (
    ctx: ChainContext,
    chain: EvmChain,
    backfillAccounts: ReadonlySet<string>,
    detection: Detection,
): EthereumAccountStateOps['fetchChangeSignal'] => {
    // A refused key or native integrity token won't fix itself before a restart,
    // so the scope follows the RPC head instead; integrityHolds lift sooner.
    const refusedScopes = new Set<string>()
    const integrityHolds = createIntegrityHolds()
    return async (addresses, scope, cursor) => {
        const key = `${scope.chainId}/${scope.networkId}`
        // Tokens arrive without touching the address's own activity, so a scan
        // that is due, or one that found tokens no read has taken up, is a
        // change whatever the block follower says.
        if (
            cursor !== null &&
            ctx.getPeraBackend(scope).services.has(HISTORY_SERVICE) &&
            addresses.some(address => {
                const accountKey = backfillKey(scope, address)
                return (
                    detection.unreadFindings.has(accountKey) ||
                    isScanDue(detection, accountKey)
                )
            })
        ) {
            return { changed: true, cursor }
        }
        if (
            cursor !== null &&
            ctx.getPeraBackend(scope).services.has(NFTS_SERVICE) &&
            addresses.some(
                address =>
                    isNftRetryDue(detection, backfillKey(scope, address)) ||
                    detection.sightings.hasSend(scope, address),
            )
        ) {
            return { changed: true, cursor }
        }
        // Plain JSON-RPC can't say which addresses a block touched, so the
        // head stands in for them, paced by readHeadSignal.
        if (refusedScopes.has(key) || integrityHolds.isHeld(key)) {
            return readHeadSignal(ctx, chain, scope, cursor)
        }
        const { services } = ctx.getPeraBackend(scope)
        if (!services.has(BLOCK_FOLLOWING_SERVICE)) {
            return readHeadSignal(ctx, chain, scope, cursor)
        }
        // Reads made without the token list left holdings behind; with it
        // back, report a change until one pass has caught them up. While the
        // backend refuses the list, the reads it would force are refused too,
        // so the paced signal below decides and its reads retry the list.
        if (
            services.has(ASSETS_SERVICE) &&
            !detection.listRefusedScopes.has(key) &&
            cursor !== null &&
            addresses.some(address => {
                const accountKey = backfillKey(scope, address)
                return (
                    backfillAccounts.has(accountKey) ||
                    isListedPassOwed(detection, accountKey)
                )
            })
        ) {
            return { changed: true, cursor }
        }
        let answer: ShouldRefreshResponse
        try {
            answer = await fetchShouldRefresh(scope, chain, addresses, cursor)
        } catch (error) {
            // A refused chain is already gated in config, so later ticks skip
            // the request; this tick still has to read the head to keep RPC going.
            if (isChainRefusedError(error)) {
                return readHeadSignal(ctx, chain, scope, cursor)
            }
            if (!isRefusedCredential(error)) throw error
            if (isIntegrityRequiredError(error)) integrityHolds.hold(key, error)
            else refusedScopes.add(key)
            return readHeadSignal(ctx, chain, scope, cursor)
        }
        if (answer.refresh && answer.round !== undefined) {
            return {
                changed: true,
                cursor:
                    cursor === null
                        ? answer.round
                        : Math.max(answer.round, cursor),
            }
        }
        if (!answer.refresh && cursor !== null) {
            return { changed: false, cursor }
        }
        // The backend omits round when it fails open, which is as good as it
        // being down: follow the paced head, which also seeds a never-synced
        // scope.
        return readHeadSignal(ctx, chain, scope, cursor)
    }
}

/**
 * `listedTokens` is the chain's token list, shared with its assets adapter;
 * without one the ops cache their own, aged by `now`. `readWindowMs` is how
 * long a read waits for others on its scope to share its block and balance
 * pass.
 */
export const createEthereumAccountStateOps = (
    ctx: ChainContext,
    chain: EvmChain,
    {
        now = Date.now,
        listedTokens = cachedWhitelist(chain, now),
        readWindowMs = ACCOUNT_READ_WINDOW_MS,
        tokenSightings = createTokenSightings(),
        scanBudget = sharedHistoryScanBudget(),
    }: {
        now?: () => number
        listedTokens?: ListedTokens
        readWindowMs?: number
        tokenSightings?: TokenSightings
        scanBudget?: HistoryScanBudget
    } = {},
): EthereumAccountStateOps => {
    const tokenIds = listedTokenIds(listedTokens)
    const backfillAccounts = new Set<string>()
    const detection: Detection = {
        now,
        lastScanAt: new Map(),
        scannedBlocks: new Map(),
        scanResumes: new Map(),
        unreadFindings: new Set(),
        sightings: tokenSightings,
        budget: scanBudget,
        listedPassAt: new Map(),
        owedListedPasses: new Set(),
        listRefusedScopes: new Set(),
        nftListings: new Map(),
        nftRetryAt: new Map(),
        reportedUnreadTokens: new Set(),
    }
    return {
        chainId: chain.row.id,
        fetchAccountState: coalescedAccountReads(
            ctx,
            chain,
            tokenIds,
            backfillAccounts,
            detection,
            readWindowMs,
        ),
        accountExists: (address, scope) =>
            readNativeFootprint(ctx, chain, address, scope),
        checkActivity: createEvmActivityCheck(ctx, chain, tokenIds),
        fetchChangeSignal: fetchChangeSignal(
            ctx,
            chain,
            backfillAccounts,
            detection,
        ),
    }
}
