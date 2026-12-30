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

import type { Decimal } from 'decimal.js'
import {
    createChainAdapterRegistry,
    keyDerivations,
    type ChainAccountNative,
    type ChainCapability,
    type ChainHoldingNative,
    type ChainId,
    type ChainScope,
    type ChainScopeKey,
    type DeriveOpts,
    type AccountChainState,
    type AccountState,
    type SigningScheme,
} from '@perawallet/wallet-core-chain-contract'
import { kmsCore, type useKMS } from '@perawallet/wallet-core-kms'
import type { MultisigParameters } from '@perawallet/wallet-core-multisig'
import {
    CHART_QUERY_TIMEOUT_MS,
    withDeadline,
    type HistoryPeriod,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    HdAccountsUnsupportedError,
    MultisigUnsupportedError,
    RootKeyDiscoveryUnsupportedError,
    SingleKeyAccountsUnsupportedError,
} from './errors'
import type {
    AccountChains,
    AccountCustody,
    HdIndex,
    ChainAccount,
    HoldingRestriction,
    LocalCustody,
    WalletAccount,
} from './models'
import { deriveClaimedKey, type ClaimOwner } from './key-claims'
import type { SignerResolution } from './signer-resolution'
import type { KeystoreSnapshot } from './credentials/credentialScheme'

/**
 * The id a chain gives one of its account kinds (`kindIdOf`). The account
 * presentation registry and backup's `kindIdOf` speak the same ids. Branded so
 * an arbitrary string (a wire value, a label) can't pass for one.
 */
export type AccountKindId = string & { readonly __brand: 'AccountKindId' }

/** For the chain that defines the kind; the runtime value is `id` itself. */
export const accountKindId = (id: string): AccountKindId => id as AccountKindId

/** The kinds of account a signing authority can move to; the app runs one flow per category. */
export const AuthorityTargetCategories = {
    /** A software key of the chain's primary scheme. */
    standard: 'standard',
    /** A software key of a post-quantum scheme. */
    postQuantum: 'postQuantum',
    hardware: 'hardware',
    /** A multisig the wallet holds a participant of. */
    shared: 'shared',
} as const

export type AuthorityTargetCategory =
    (typeof AuthorityTargetCategories)[keyof typeof AuthorityTargetCategories]

/** A target kind the chain lists, filed under the category whose flow shows it. */
export type AuthorityTargetKind = {
    readonly id: string
    readonly category: AuthorityTargetCategory
}

/** Moving an account's signing authority to another account. */
export type AccountAuthorityOps = {
    /** Switches discovery of delegated accounts and new delegations; never signing. */
    readonly capability: ChainCapability
    /** On-chain accounts whose authority is `authorityAddress` on `scope`. */
    fetchDelegatedAddresses(
        authorityAddress: string,
        scope: ChainScope,
    ): Promise<string[]>
    /** Every kind `isEligibleTarget` answers for. */
    readonly targetKinds: readonly AuthorityTargetKind[]
    isDelegated(account: WalletAccount, scope: ChainScope): boolean
    /** Held accounts whose authority is `address` on any of the chain's scopes; never `address` itself. */
    accountsDelegatedTo(
        address: string,
        accounts: WalletAccount[],
    ): WalletAccount[]
    /** Reads any switch the kind depends on (a capability, a network) itself. */
    isEligibleTarget(
        kindId: AuthorityTargetKind['id'],
        target: WalletAccount,
        source: WalletAccount,
        accounts: WalletAccount[],
        scope: ChainScope,
    ): boolean
    /**
     * Whether something held could sign for the account if it were its own
     * authority, whatever it is delegated to now.
     */
    canSignForItself(account: WalletAccount, accounts: WalletAccount[]): boolean
    /** Whether the account can produce a usable delegated program signature. */
    canSignProgram(account: WalletAccount, scope: ChainScope): boolean
    /**
     * Whether moving `source`'s authority to `target` gives up a protection
     * the current authority has, so the user is warned first.
     */
    isAuthorityDowngrade(
        source: WalletAccount,
        target: WalletAccount,
        accounts: WalletAccount[],
        scope: ChainScope,
    ): boolean
}

/** The `custody.seed` a local key kind is stored under; `null` is the chain's standalone kind. */
export type LocalKeySeed = LocalCustody['seed']

/** A software key kind a chain mints. */
export type LocalKeyKind = {
    seed: LocalKeySeed
    signingScheme: SigningScheme
    isHd: boolean
    /** The first is the count an import entry opens when it names none. */
    mnemonicWordCounts: readonly number[]
    /**
     * Phrase lengths this chain's own wallets usually give out. An HD import of
     * one of these lengths walks this chain first.
     */
    typicalWordCounts?: readonly number[]
    /** False: reachable only from its own import entry, never from a word count. */
    isAutoDetected: boolean
}

/** One key as the keystore snapshot lists it. */
export type KeystoreEntry = KeystoreSnapshot[number]

/** What a chain rebuilds of an account record from a signing key it minted. */
export type RecoveredKeyRecord = {
    custody: LocalCustody
    entry: ChainAccount
}

export type DecodedAccountRecord = {
    custody: AccountCustody
    chains: AccountChains
}

export type DecodedLegacyRecord = {
    record: DecodedAccountRecord
    /** The record's kind couldn't be kept, so it decoded as a keyless watch account. */
    isDowngraded: boolean
}

/** The authority a legacy account record persisted. */
export type DecodedLegacyAuthority = {
    /** The authority address on each scope the record names. */
    byScope: Partial<Record<ChainScopeKey, string>>
    /** A lone authority that predates per-scope records; absent once `byScope` holds any. */
    unscoped?: string
}

/** How a multisig's parameters sit in its chain entry's `native` data. */
export type AccountMultisigNativeOps = {
    /** `undefined` when a legacy record lacks them. */
    parametersOf(
        native: Optional<ChainAccountNative>,
    ): Optional<MultisigParameters>
    /** `native` with `parameters` stored; every other member of it is kept. */
    withParameters(
        native: Optional<ChainAccountNative>,
        parameters: MultisigParameters,
    ): ChainAccountNative
}

export type AccountHoldingSnapshot = {
    assetId: string
    /** Base units. */
    amount: Decimal
    /** Absent on a chain whose holdings carry no data of their own. */
    native?: ChainHoldingNative
}

/** What a chain says about a holding, for chain-neutral readers. */
export type HoldingDescription = {
    restriction: Nullable<HoldingRestriction>
}

/** One point of a portfolio's value over time. */
export type PortfolioHistoryPoint = {
    /** Unix ms. */
    timestamp: number
    usdValue: Decimal
    /** Display units of the chain's native asset. */
    nativeValue: Decimal
}

/** One point of a single holding's balance and value over time. */
export type HoldingBalanceHistoryPoint = {
    /** Unix ms. */
    timestamp: number
    /** Display units. */
    amount: Decimal
    usdValue: Decimal
}

export type UnrefreshedHoldingsPart = {
    includes(assetId: string): boolean
    /** Why the read missed them. */
    error: unknown
}

/**
 * Stored holdings a read could not see; the syncer keeps every row `includes`
 * names as it is. Only the parts mark the account's view stale, split so a
 * failed NFT read doesn't flag balances, nor a failed token read the gallery.
 * A row outside both parts is kept quietly: a contract that fails every read.
 */
export type UnrefreshedHoldings = UnrefreshedHoldingsPart & {
    fungibles?: UnrefreshedHoldingsPart
    collectibles?: UnrefreshedHoldingsPart
}

/** One read of an account's balance, holdings and signer, as the syncer persists it. */
export type AccountStateSnapshot = {
    /** Base units of the chain's native asset. */
    nativeBalanceBaseUnits: Decimal
    /** Persisted to `account_chain_state`; amounts inside are in base units. */
    chainState: AccountChainState
    /** Includes the native asset, so reads sort and page it like any holding. */
    holdings: AccountHoldingSnapshot[]
    /**
     * The lowest chain position across every source read, so the sync checkpoint
     * only advances past what was actually observed. Null when the source omits
     * it.
     */
    observedCursor: Nullable<number>
    /**
     * Set when part of the holdings could not be read: those stored rows are
     * kept, not removed for being absent from `holdings`.
     */
    unrefreshedHoldings?: UnrefreshedHoldings
}

/** An authority observed outside a sync; `toChainState` fills in the rest of the state. */
export type ObservedChainState = { authorityAddress: Nullable<string> }

export type AccountChangeSignal = {
    /** Whether any of the addresses changed after the cursor. */
    changed: boolean
    /**
     * The chain position (block or round) to pass as the next cursor. After a
     * change it is only a fallback: the caller checkpoints on the lowest
     * `observedCursor` its reads returned, since a change-signal source ahead
     * of the node the reads came from would otherwise skip a change.
     */
    cursor: number
}

export type AccountStateReadHint = {
    /** What the last sync on this scope persisted; undefined when it never synced. */
    priorChainState: Optional<AccountChainState>
    /** Tokens the user added on this scope, whose balances a chain without opt-in reads too; absent means none. */
    addedTokenIds?: readonly string[]
    /** The syncer persists this read, so a chain may do work that only pays off for an account the wallet holds, such as discovering what it received. */
    isPersisted?: boolean
    /** The user asked for this read (pull-to-refresh), so a chain may skip the backend's caches. */
    isUserRefresh?: boolean
}

export type GetPublicKey = (params: HdIndex) => Promise<Uint8Array>

/**
 * The `useKMS()` keystore the reveal hook passes. A chain's `revealPrivateKey`
 * declares only the slice of it the chain reads.
 */
export type PrivateKeyKeystore = ReturnType<typeof useKMS>

export type MintedAccount = {
    /** Not yet persisted. */
    account: WalletAccount
    seedKeyId: string
    /** This call created the seed, so abandoning the account must remove it. */
    isNewSeed: boolean
}

/** An address the same words control under another key kind. */
export type AlternateImportKind = { seed: LocalKeySeed; address: string }

/** Creation and import for the chain's non-HD `localKeyKinds`. */
export type SingleKeyAccountOps = {
    /**
     * A new seed is saved under `id`, which the caller may already have marked
     * provisional.
     */
    create(
        request: { seed: LocalKeySeed; id?: string },
        scope: ChainScope,
    ): Promise<MintedAccount>
    /**
     * Awaits `save` on each account before minting the next, so a failure part-way keeps
     * what was already saved. Candidates `isHeld` accepts are skipped before minting where
     * the address is known up front. A kind that can resolve to several accounts returns
     * an array even when it mints one.
     */
    importMnemonic(
        request: {
            seed: LocalKeySeed
            /** Wordlist indices; the caller zeroes them. */
            mnemonicIndices: Uint16Array
            isHeld: (address: string) => boolean
            /**
             * The only address to import. Words that don't control it throw
             * `AddressMismatchError` before anything is minted.
             */
            expectedAddress?: string
        },
        scope: ChainScope,
        save: (minted: MintedAccount) => Promise<void>,
    ): Promise<WalletAccount | WalletAccount[]>
    /**
     * Whether the words decode as a `seed` phrase, checksum included. Asked
     * only for this chain's non-HD kinds. Never throws.
     */
    isValidMnemonic(
        seed: LocalKeySeed,
        /** Wordlist indices; the caller zeroes them. */
        mnemonicIndices: Uint16Array,
    ): boolean
    /**
     * Two kinds can share a word count, so an import that detected `seed`
     * may have meant another. Returns the on-chain accounts the same words
     * control under the other kinds. Advisory, so it never blocks an import:
     * a failed probe reads as none.
     */
    findAlternateImportKinds(
        seed: LocalKeySeed,
        /** Wordlist indices; the caller zeroes them. */
        mnemonicIndices: Uint16Array,
        scope: ChainScope,
    ): Promise<readonly AlternateImportKind[]>
}

/** The chain-specific half of account state, discovery, creation and delegation; registered by the chain package. */
export interface AccountsChainAdapter {
    readonly chainId: ChainId
    fetchAccountState(
        address: string,
        scope: ChainScope,
        hint: AccountStateReadHint,
    ): Promise<AccountStateSnapshot>
    /**
     * The chain's `AccountChainState` for an account known only by its
     * authority; every other field takes the chain's never-synced default.
     */
    toChainState(observed: ObservedChainState): AccountChainState
    /** The chain-neutral facts `AccountState` carries beside `chainState`. */
    summarizeChainState(
        chainState: AccountChainState,
    ): Pick<AccountState, 'reserveBalance' | 'heldTokenCount'>
    /**
     * Whether no sync has yet looked for every token the account may hold, so
     * finding no balance proves nothing. Absent on a chain whose account read
     * always covers every holding.
     */
    hasUnreadHoldings?(chainState: AccountChainState): boolean
    /**
     * When each held asset was acquired, keyed by asset id; higher means later.
     * Orders the collectibles gallery. Absent on a chain with no such order.
     */
    fetchHoldingAcquisitionOrder?(
        address: string,
        scope: ChainScope,
    ): Promise<Map<string, number>>
    /** Absent on a chain whose holdings carry no data to describe. */
    describeHolding?(native: ChainHoldingNative): HoldingDescription
    /**
     * The summed value of `addresses` over `period`. `null` when the network
     * serves no portfolio history for addresses that hold something there.
     * `[]` is a source with no points; an adapter may also answer it on such a
     * network while the addresses hold nothing, since an empty source adds
     * nothing to the sum. Absent on a chain with no portfolio history source.
     */
    fetchPortfolioHistory?(
        addresses: string[],
        period: HistoryPeriod,
        scope: ChainScope,
        signal?: AbortSignal,
    ): Promise<Nullable<PortfolioHistoryPoint[]>>
    /** One holding's history. Absent on a chain with no such source. */
    fetchHoldingBalanceHistory?(
        address: string,
        assetId: string,
        period: HistoryPeriod,
        scope: ChainScope,
        signal?: AbortSignal,
    ): Promise<HoldingBalanceHistoryPoint[]>
    /**
     * Whether a sync pass has anything to read. A null cursor has never
     * synced, so it always reports a change. Absent on a chain whose change
     * signal lives outside the adapter.
     */
    fetchChangeSignal?(
        addresses: string[],
        scope: ChainScope,
        cursor: Nullable<number>,
    ): Promise<AccountChangeSignal>
    /**
     * The most `fetchAccountState` calls a sync keeps in flight on one scope.
     * Absent: every address's read starts at once, for a chain that batches
     * concurrent reads. Bounds the reads only: the syncer applies their
     * results a few at a time whatever this is.
     */
    readonly maxConcurrentStateReads?: number
    /**
     * Any on-chain footprint counts, not only a funded balance. Rejects when
     * the probe can't be made, so "no footprint" and "unknown" stay apart.
     */
    accountExists(address: string, scope: ChainScope): Promise<boolean>
    /**
     * Batch activity probe for HD discovery. Rejects when the batch can't be
     * checked at all, so "no activity" and "unknown" stay apart; the walks read
     * a rejected batch as inactive, so the gap limit still ends the scan.
     * An adapter that can tell a failed read from a negative one leaves the
     * address out of the map: callers read it as inactive, and a walk counts
     * that batch as partly answered.
     * Once `signal` aborts the walk has given up on the batch: the adapter
     * starts no further lookup for it and may reject. An adapter that ignores
     * it stays correct.
     */
    checkActivity(
        addresses: string[],
        scope: ChainScope,
        signal?: AbortSignal,
    ): Promise<Map<string, boolean>>
    /**
     * Public keys from the in-memory XHD root key `prepareHDMasterKey`
     * returns, for discovery before the seed is persisted. Absent on a chain
     * whose keys don't derive from that root.
     */
    createPublicKeyGetter?(rootKey: Uint8Array): GetPublicKey
    /**
     * Keystore id of the HD child at these coordinates, computed without
     * deriving. Stored accounts reference this id, so its format never changes,
     * and it must equal the `keyPairId` the chain's `KeyDerivation` returns.
     */
    hdKeyPairId(seedKeyId: string, index: HdIndex): string
    /** Throws `InvalidHdPathError` when `hdPath` is malformed or names other coordinates. */
    assertHdPathMatches(hdPath: string, index: HdIndex): void
    /** Every software key kind the chain mints, in auto-detection order. */
    readonly localKeyKinds: readonly LocalKeyKind[]
    /**
     * Which of two accounts sharing an address on this chain survives: higher
     * wins. Absent: every account ranks 0, so the first occurrence survives.
     */
    duplicateRank?(account: WalletAccount): number
    /** The account's kind, whatever its authority. Analytics reports it, so an id never changes. */
    kindIdOf(account: WalletAccount): AccountKindId
    /**
     * The custody and chain entries of an account record the store persisted
     * before it held only those, or `undefined` when the record isn't this
     * chain's. Runs during hydration, so it never throws. Absent on a chain
     * the store never persisted in an older shape.
     */
    decodeLegacyRecord?(raw: unknown): Optional<DecodedLegacyRecord>
    /**
     * The authority a legacy record persisted beside its account fields, or
     * `undefined` when it holds none. Runs during hydration, so it never
     * throws. Absent on a chain whose records never held one.
     */
    decodeLegacyAuthority?(raw: unknown): Optional<DecodedLegacyAuthority>
    /**
     * The custody and chain entry of the account `key` signs for, rebuilt from
     * the keystore alone, or `undefined` for a seed, secret, passkey or any key
     * another chain minted. Never throws. Absent on a chain whose keys can't be
     * told from the keystore entry.
     */
    recoverKeyRecord?(
        key: KeystoreEntry,
        keys: KeystoreSnapshot,
        scope: ChainScope,
    ): Optional<RecoveredKeyRecord>
    /** Absent on a chain without multisig accounts. */
    readonly multisigNative?: AccountMultisigNativeOps
    /** Absent on a chain whose only software accounts are HD. */
    readonly singleKeyAccounts?: SingleKeyAccountOps
    /**
     * Reads a standalone account's private key back from the keystore. The
     * caller zeroes the bytes. Absent on a chain whose standalone secret is a
     * mnemonic, which the passphrase flow shows instead.
     */
    revealPrivateKey?(
        keystore: PrivateKeyKeystore,
        keyPairId: string,
        domain: string,
    ): Promise<Uint8Array>
    /**
     * The key bytes of user-entered text. Throws the chain's validation error,
     * which never carries the input. The caller zeroes the result. Absent on a
     * chain that imports no raw private keys.
     */
    parsePrivateKey?(input: string): Uint8Array
    /** The text a user copies into another wallet; `privateKey` is left untouched. */
    formatPrivateKey?(privateKey: Uint8Array): string
    /** Absent on a chain whose signing authority can't move to another account. */
    readonly authority?: AccountAuthorityOps
    /** `account` need not be in `accounts`; whatever signs for it must be. */
    resolveSigner(
        account: WalletAccount,
        accounts: WalletAccount[],
        scope: ChainScope,
    ): SignerResolution
    /**
     * The account whose key authorises `account` (itself when nothing is
     * delegated), with no signability check. Null only when that account isn't
     * held.
     */
    getAuthAccount(
        account: WalletAccount,
        accounts: WalletAccount[],
        scope: ChainScope,
    ): Nullable<WalletAccount>
    /**
     * Fills in record data this chain needs that older records lack, or
     * returns `account` itself. May read the keystore.
     */
    backfillRecord?(account: WalletAccount): WalletAccount
}

export const accountsChainAdapters =
    createChainAdapterRegistry<AccountsChainAdapter>('accounts')

/** Derivation options for the chain's HD key kind on `scope`. */
export const hdDeriveOpts = (scope: ChainScope): DeriveOpts => {
    const hdKind = accountsChainAdapters
        .get(scope.chainId)
        .localKeyKinds.find(kind => kind.isHd)
    if (!hdKind) {
        throw new HdAccountsUnsupportedError(scope.chainId)
    }
    return { scheme: hdKind.signingScheme, networkId: scope.networkId }
}

/**
 * Runs `derive`, which saves the HD child at `index` of `seedKeyId` on
 * `chainId` for an account that will hold it, claimed as {@link deriveClaimedKey}
 * describes. Every flow that derives an HD key and stores its account
 * afterwards must go through this.
 */
export const deriveClaimedHdKey = <T extends { keyPairId: string }>(
    chainId: ChainId,
    seedKeyId: string,
    index: HdIndex,
    derive: () => Promise<T>,
    owner?: ClaimOwner,
): Promise<T> =>
    deriveClaimedKey(
        accountsChainAdapters.has(chainId)
            ? accountsChainAdapters.get(chainId).hdKeyPairId(seedKeyId, index)
            : undefined,
        derive,
        owner,
    )

/** Derives the HD child at `index` through the chain's registered `KeyDerivation`, claimed. */
export const deriveHdKeyForAccount = async (
    chainId: ChainId,
    seedKeyId: string,
    { account, keyIndex }: HdIndex,
    opts: DeriveOpts,
    owner?: ClaimOwner,
) =>
    deriveClaimedHdKey(
        chainId,
        seedKeyId,
        { account, keyIndex },
        () =>
            keyDerivations
                .get(chainId)
                .deriveAccount(kmsCore, seedKeyId, account, keyIndex, opts),
        owner,
    )

/** Derives the HD child through the chain's registered `KeyDerivation`. */
export const deriveHdAccount = async (
    scope: ChainScope,
    seedKeyId: string,
    index: HdIndex,
) => deriveHdKeyForAccount(scope.chainId, seedKeyId, index, hdDeriveOpts(scope))

/** Throws {@link SingleKeyAccountsUnsupportedError} on a chain without single-key accounts. */
export const requireSingleKeyAccounts = (
    adapter: AccountsChainAdapter,
): SingleKeyAccountOps => {
    if (!adapter.singleKeyAccounts) {
        throw new SingleKeyAccountsUnsupportedError(adapter.chainId)
    }
    return adapter.singleKeyAccounts
}

/** Throws {@link MultisigUnsupportedError} on a chain without multisig accounts. */
export const requireMultisigNative = (
    adapter: AccountsChainAdapter,
): AccountMultisigNativeOps => {
    if (!adapter.multisigNative) {
        throw new MultisigUnsupportedError(adapter.chainId)
    }
    return adapter.multisigNative
}

/** Throws {@link RootKeyDiscoveryUnsupportedError} on a chain whose keys don't derive from the XHD root. */
export const requirePublicKeyGetter = (
    adapter: AccountsChainAdapter,
): NonNullable<AccountsChainAdapter['createPublicKeyGetter']> => {
    if (!adapter.createPublicKeyGetter) {
        throw new RootKeyDiscoveryUnsupportedError(adapter.chainId)
    }
    return adapter.createPublicKeyGetter.bind(adapter)
}

/** Empty, without a request, on a chain that declares no `authority`. */
export const fetchDelegatedAddresses = async (
    authorityAddress: string,
    scope: ChainScope,
): Promise<string[]> =>
    accountsChainAdapters
        .get(scope.chainId)
        .authority?.fetchDelegatedAddresses(authorityAddress, scope) ?? []

/** Rejects when the chain's probe can't be made; see `AccountsChainAdapter.accountExists`. */
export const fetchAccountExistsOn = (
    address: string,
    scope: ChainScope,
): Promise<boolean> =>
    accountsChainAdapters.get(scope.chainId).accountExists(address, scope)

/** Empty, without a request, on a chain with no acquisition order. */
export const fetchHoldingAcquisitionOrder = async (
    address: string,
    scope: ChainScope,
): Promise<Map<string, number>> => {
    const adapter = accountsChainAdapters.get(scope.chainId)
    return adapter.fetchHoldingAcquisitionOrder
        ? adapter.fetchHoldingAcquisitionOrder(address, scope)
        : new Map()
}

/**
 * `null`, without a request, on a chain with no portfolio history source.
 * Rejects once the chain has not answered in `CHART_QUERY_TIMEOUT_MS`, and
 * aborts the requests it started: a history read is several requests in
 * sequence, each with its own timeout. `signal` cancels it early.
 */
export const fetchPortfolioHistory = async (
    addresses: string[],
    period: HistoryPeriod,
    scope: ChainScope,
    signal?: AbortSignal,
): Promise<Nullable<PortfolioHistoryPoint[]>> =>
    (await withDeadline(
        async deadline =>
            accountsChainAdapters
                .get(scope.chainId)
                .fetchPortfolioHistory?.(addresses, period, scope, deadline),
        CHART_QUERY_TIMEOUT_MS,
        'portfolio history',
        signal,
    )) ?? null

/** Empty, without a request, on a chain with no holding history source; ends on the same deadline as the portfolio history. */
export const fetchHoldingBalanceHistory = async (
    address: string,
    assetId: string,
    period: HistoryPeriod,
    scope: ChainScope,
    signal?: AbortSignal,
): Promise<HoldingBalanceHistoryPoint[]> =>
    (await withDeadline(
        async deadline =>
            accountsChainAdapters
                .get(scope.chainId)
                .fetchHoldingBalanceHistory?.(
                    address,
                    assetId,
                    period,
                    scope,
                    deadline,
                ),
        CHART_QUERY_TIMEOUT_MS,
        'holding balance history',
        signal,
    )) ?? []

/** No restriction when the holding has no data or the chain describes none. */
export const describeHolding = (
    chainId: ChainId,
    native: Nullable<ChainHoldingNative>,
): HoldingDescription =>
    (native &&
        accountsChainAdapters.get(chainId).describeHolding?.(native)) || {
        restriction: null,
    }
