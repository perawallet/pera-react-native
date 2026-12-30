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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
    LaunchAccountModes,
    type AccountChains,
    type AccountCustody,
    type AccountsState,
    type AccountSortMode,
    type ChainAccount,
    type EnableChainOptions,
    type HardwareWalletAccount,
    type HardwareWalletDetails,
    type HdIndexLimit,
    type LaunchAccountMode,
    type PreservedAccountRecord,
    type RecordedAuthorities,
    type WalletAccount,
} from '../models'
import {
    gateWritesOnHydration,
    generateOrderedUniqueId,
    guardedPersist,
    logger,
    registerStore,
    type WithPersist,
    type Nullable,
    type Optional,
    type Maybe,
} from '@perawallet/wallet-core-shared'
import {
    addressCodecs,
    addressKeyOf,
    CHAIN_IDS,
    keyDerivations,
    toScopeKey,
    type ChainDescriptor,
    type ChainFamily,
    type ChainId,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    getChainDescriptor,
    selectChainNetworkId,
    useNetworkStore,
} from '@perawallet/wallet-core-chain-shared'
import { kmsCore, zeroBytes } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    accountsChainAdapters,
    deriveHdKeyForAccount,
    type DecodedAccountRecord,
    type DecodedLegacyRecord,
} from '../chain-adapter'
import {
    buildAccount,
    canDerive,
    canImportRawKey,
    chainAccountOf,
    defaultChains,
    eligibleChains,
    eligibleChainsInFamily,
    findAddressHolder,
    findHardwareHolder,
    findPathHolder,
    hardwareJoinCandidates,
    hdDiscoveryChains,
    hdHolderAt,
    hdIndexOf,
    isKeyReferenced,
    seedMintableScheme,
    seedOf,
    signingKeyOn,
    withEnablement,
} from '../credentials'
import { standaloneKeySchemes } from '../credentials/eligibility'
import {
    AccountNotFoundError,
    AccountsStorageUnavailableError,
    AddressMismatchError,
    ChainNotEligibleError,
    LastChainRemovalError,
    DeviceAddressRequiredError,
    DuplicateAccountError,
    InvalidChainAddressError,
    RawKeyImportUnsupportedError,
    WalletCannotDeriveError,
} from '../errors'
import { createWalletDiscoveryTracker } from '../discovery-progress'
import { countAccountsMigration } from './preservedRecords'
import {
    DEFAULT_ACCOUNT_NAME_TEMPLATES,
    isUnnamed,
    withAccountNames,
} from '../account-names'
import {
    discoverWalletActivity,
    hdPathKey,
    type ProbedHdIndex,
} from '../hd-walk'
import { isKeyClaimed, isKeyClaimedByOthers, trackWalk } from '../key-claims'
import { useAccountChainStateStore } from './accountChainState'
import { useAccountRemovalTombstoneStore } from './removalTombstones'
import {
    isHardwareWalletAccount,
    isSameAddress,
    isWatchAccount,
} from '../utils'

// A literal, so pera/store-migration-fixtures can read the name statically.
const STORE_NAME = 'accounts-store'
/** The key the store persists under, and the stem of its quarantine and snapshot keys. */
export const ACCOUNTS_STORE_NAME = STORE_NAME
// Changing `migrateAccountsState` adds the payload the outgoing version wrote
// to conformance/src/suites/store-migration/fixtures.ts. Bumping this adds the
// payload the new version writes, and pera/store-migration-fixtures fails
// lint without it.
const STORE_VERSION = 7

type PersistedAccountsState = Pick<
    AccountsState,
    | 'accounts'
    | 'selectedAccountId'
    | 'sortMode'
    | 'manualAccountOrder'
    | 'launchAccountMode'
    | 'launchAccountId'
    | 'authorities'
    | 'unscopedAuthorities'
> &
    Partial<
        Pick<AccountsState, 'connectionRevokedThrough' | 'preservedRecords'>
    >

type PersistedRecord = Record<string, unknown> & {
    id?: unknown
    address?: string
}

type PersistedEntry = Maybe<PersistedRecord>

/** State as v0-v4 persisted it: records carried the legacy fields, and selection was keyed by address. */
type LegacyPersistedState = Partial<
    Omit<PersistedAccountsState, 'accounts'>
> & {
    accounts?: PersistedEntry[]
    selectedAccountAddress?: Nullable<string>
    launchAccountAddress?: Nullable<string>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

/** A record already held only as custody and chain entries, as one for a chain with no accounts adapter can be. */
const currentShapeOf = (raw: PersistedRecord): Optional<DecodedAccountRecord> =>
    isObject(raw.custody) &&
    typeof raw.custody.kind === 'string' &&
    isObject(raw.chains) &&
    Object.keys(raw.chains).length > 0
        ? {
              custody: raw.custody as AccountCustody,
              chains: raw.chains as AccountChains,
          }
        : undefined

const decodeRecord = (raw: PersistedRecord): Optional<DecodedLegacyRecord> => {
    const decoded = CHAIN_IDS.flatMap(chainId => {
        if (!accountsChainAdapters.has(chainId)) return []
        const adapter = accountsChainAdapters.get(chainId)
        return adapter.decodeLegacyRecord?.(raw) ?? []
    })[0]
    if (decoded) return decoded
    const record = currentShapeOf(raw)
    return record ? { record, isDowngraded: false } : undefined
}

const persistedIdOf = (raw: PersistedEntry): Optional<string> =>
    isObject(raw) && typeof raw.id === 'string' && raw.id !== ''
        ? raw.id
        : undefined

/**
 * The id for a record persisted without one, derived from its first chain
 * address. It must be the same wherever the migration runs: the extension's
 * popup and offscreen document each migrate the same payload, and a random id
 * would differ between them. The `legacy:` prefix can't collide with the
 * UUIDs `buildAccount` mints.
 */
const derivedIdOf = ({ chains }: DecodedAccountRecord): string => {
    const chainId = CHAIN_IDS.find(id => chains[id])
    return chainId ? `legacy:${chainId}:${chains[chainId]?.address}` : 'legacy'
}

type MigratedRecord = {
    /** The address the record was persisted under before v5, which selection named. */
    legacyAddress: Optional<string>
    account: WalletAccount
}

type LiftedAuthorities = Pick<
    PersistedAccountsState,
    'authorities' | 'unscopedAuthorities'
>

/**
 * Files the authority each chain decodes from `raw` under the address the
 * record holds on that chain. Records persisted before v4 carried authority
 * beside their account fields.
 */
const liftLegacyAuthority = (
    raw: PersistedRecord,
    { chains }: DecodedAccountRecord,
    into: LiftedAuthorities,
): void => {
    for (const chainId of CHAIN_IDS) {
        const address = chains[chainId]?.address
        if (address === undefined || !accountsChainAdapters.has(chainId)) {
            continue
        }
        const decoded = accountsChainAdapters
            .get(chainId)
            .decodeLegacyAuthority?.(raw)
        if (!decoded) continue
        for (const [key, authority] of Object.entries(decoded.byScope) as [
            ChainScopeKey,
            Optional<string>,
        ][]) {
            if (authority === undefined) continue
            into.authorities[key] = {
                ...into.authorities[key],
                [address]: authority,
            }
        }
        if (decoded.unscoped !== undefined) {
            into.unscopedAuthorities[address] = decoded.unscoped
        }
    }
}

type MigratedRecords = {
    records: MigratedRecord[]
    preserved: PreservedAccountRecord[]
}

// No migration ever wrote ids, so a record persisted without one gets a
// derived id rather than losing the account. A record that cannot be carried
// over intact is kept as persisted beside the account it became, if any.
const migrateRecords = (
    entries: readonly PersistedEntry[],
    version: number,
    lifted: LiftedAuthorities,
): MigratedRecords => {
    const usedIds = new Set(
        entries.flatMap(entry => persistedIdOf(entry) ?? []),
    )
    const uniqueId = (base: string): string => {
        let id = base
        for (let repeat = 2; usedIds.has(id); repeat++) {
            id = `${base}:${repeat}`
        }
        usedIds.add(id)
        return id
    }
    const records: MigratedRecord[] = []
    const preserved: PreservedAccountRecord[] = []
    for (const entry of entries) {
        const original = JSON.stringify(entry)
        // Before v2 the stored custody is ignored, and every undecodable entry is kept as persisted.
        const raw =
            isObject(entry) && version < 2 ? stripPreV2Custody(entry) : entry
        const decoded = isObject(raw) ? decodeRecord(raw) : undefined
        if (!isObject(raw) || !decoded) {
            preserved.push({
                raw: original,
                storedVersion: version,
                reason: 'undecodable',
            })
            continue
        }
        liftLegacyAuthority(raw, decoded.record, lifted)
        const id = persistedIdOf(raw) ?? uniqueId(derivedIdOf(decoded.record))
        records.push({
            legacyAddress:
                typeof raw.address === 'string' ? raw.address : undefined,
            account: {
                id,
                name: typeof raw.name === 'string' ? raw.name : '',
                ...decoded.record,
            },
        })
        if (decoded.isDowngraded) {
            preserved.push({
                raw: original,
                storedVersion: version,
                reason: 'downgraded',
                accountId: id,
            })
        }
    }
    return { records, preserved }
}

// Before v2 the legacy `type` and details were authoritative, and v1's
// `provenance`/`credentials` were derived from them, so all of it is dropped
// and the legacy fields decode again.
const stripPreV2Custody = (raw: PersistedRecord): PersistedRecord => {
    const rest = { ...raw }
    delete rest.provenance
    delete rest.credentials
    delete rest.custody
    delete rest.chains
    return rest
}

/** The id of the account that held `address` before the migration; `null` when none did. */
const idForLegacyAddress = (
    address: Maybe<string>,
    records: readonly MigratedRecord[],
): Nullable<string> => {
    if (!address) return null
    return (
        records.find(record => record.legacyAddress === address)?.account.id ??
        null
    )
}

// Entries in `held` win: they were persisted alongside the records the legacy
// fields came from, so they are at least as recent.
const mergeAuthorities = (
    lifted: RecordedAuthorities,
    held: Optional<RecordedAuthorities>,
): RecordedAuthorities => {
    const merged: RecordedAuthorities = { ...lifted }
    for (const [key, entries] of Object.entries(held ?? {}) as [
        keyof RecordedAuthorities,
        Record<string, string>,
    ][]) {
        merged[key] = { ...merged[key], ...entries }
    }
    return merged
}

const withoutAddress = <V>(
    entries: Record<string, V>,
    address: string,
): Record<string, V> => {
    if (!(address in entries)) return entries
    const { [address]: _removed, ...rest } = entries
    return rest
}

// Before v5 every record decodes through the registered chain adapters, so
// this runs only after they register (`rehydrateAccountsStore`).
const migrateToV5 = (
    persistedState: unknown,
    version: number,
): PersistedAccountsState => {
    const state = (persistedState ?? {}) as LegacyPersistedState
    const lifted: LiftedAuthorities = {
        authorities: {},
        unscopedAuthorities: {},
    }
    const { records, preserved } = migrateRecords(
        state.accounts ?? [],
        version,
        lifted,
    )
    const accounts = records.map(record => record.account)
    const idOf = (address: Maybe<string>) =>
        idForLegacyAddress(address, records)
    const launchAccountId = idOf(state.launchAccountAddress)
    return {
        accounts,
        preservedRecords: [...(state.preservedRecords ?? []), ...preserved],
        selectedAccountId: idOf(state.selectedAccountAddress),
        sortMode: state.sortMode ?? 'manual',
        manualAccountOrder: (state.manualAccountOrder ?? []).flatMap(
            address => idOf(address) ?? [],
        ),
        launchAccountMode: launchAccountId
            ? (state.launchAccountMode ?? LaunchAccountModes.lastUsed)
            : LaunchAccountModes.lastUsed,
        launchAccountId,
        authorities: mergeAuthorities(lifted.authorities, state.authorities),
        unscopedAuthorities: {
            ...lifted.unscopedAuthorities,
            ...state.unscopedAuthorities,
        },
    }
}

// A fixed 0 rather than the current time: the extension's popup and offscreen
// document each migrate the same payload and must write the same record.
const stampPreRecordEntries = (account: WalletAccount): WalletAccount => ({
    ...account,
    chains: Object.fromEntries(
        Object.entries(account.chains).map(([id, entry]) => [
            id,
            entry ? withEnablement(entry, 'created', 0) : entry,
        ]),
    ),
})

const truncatedAddressOf = (account: WalletAccount): string => {
    const chainId = CHAIN_IDS.find(id => account.chains[id])
    const address = chainId && account.chains[chainId]?.address
    if (!chainId || !address) return ''
    return addressCodecs.has(chainId)
        ? addressCodecs.get(chainId).truncate(address)
        : address
}

// Before v7 an unnamed account showed "Account #N" when it had an HD or device
// position, and its truncated address otherwise; each is stored as its name
// now. In English: translations load after the store hydrates.
const nameUnnamedAccounts = (
    accounts: readonly WalletAccount[],
): WalletAccount[] =>
    withAccountNames(
        accounts.map(account => {
            const hasPosition =
                hdIndexOf(account) !== undefined ||
                isHardwareWalletAccount(account)
            return isUnnamed(account) && !hasPosition
                ? { ...account, name: truncatedAddressOf(account) }
                : account
        }),
        DEFAULT_ACCOUNT_NAME_TEMPLATES,
    )

/**
 * Each record keeps only its custody and chain entries, the authority it
 * carried before v4 moving into the authority maps. A record no chain decodes
 * intact, or that decodes only as a downgrade, is kept as persisted in
 * `preservedRecords` rather than dropped. Selection moves from addresses to account ids. Every
 * entry persisted before v6 is recorded as enabled at creation, and every
 * account persisted before v7 without a name gets the one it showed.
 */
export const migrateAccountsState = (
    persistedState: unknown,
    version: number,
): PersistedAccountsState => {
    if (version >= STORE_VERSION) {
        return persistedState as PersistedAccountsState
    }
    const state =
        version >= 5
            ? (persistedState as PersistedAccountsState)
            : migrateToV5(persistedState, version)
    const accounts = state.accounts ?? []
    return {
        ...state,
        accounts: nameUnnamedAccounts(
            version >= 6 ? accounts : accounts.map(stampPreRecordEntries),
        ),
    }
}

type ChainAddress = { chainId: ChainId; address: string }

const chainAddressesOf = (account: WalletAccount): ChainAddress[] =>
    CHAIN_IDS.flatMap(chainId => {
        const address = chainAccountOf(account, chainId)?.address
        return address === undefined ? [] : [{ chainId, address }]
    })

/** The first of `candidate`'s addresses that `existing` also holds on the same chain. */
const sharedChainAddress = (
    candidate: readonly ChainAddress[],
    existing: readonly ChainAddress[],
): Optional<ChainAddress> => {
    const existingByChain = new Map(
        existing.map(({ chainId, address }) => [chainId, address]),
    )
    return candidate.find(({ chainId, address }) => {
        const theirs = existingByChain.get(chainId)
        return theirs !== undefined && isSameAddress(chainId, address, theirs)
    })
}

const duplicateRankOn = (chainId: ChainId, account: WalletAccount): number =>
    accountsChainAdapters.has(chainId)
        ? (accountsChainAdapters.get(chainId).duplicateRank?.(account) ?? 0)
        : 0

/**
 * Collapse accounts that hold the same address on the same chain, the
 * account that chain ranks higher winning (`duplicateRank`) and equal ranks
 * keeping the first occurrence. One account holding one address on two
 * chains is not a duplicate. The survivor sits at the index where it *first*
 * collided:
 * `manualAccountOrder`, `selectedAccountId` and the rendered list all read
 * this array, so a dedupe that reorders accounts would be a worse bug than the
 * one it fixes.
 *
 * The winner is kept wholesale — fields are deliberately NOT merged between
 * the two entries. Merging watch state into a signing account is a specific,
 * intentional operation (`upgradeWatchAccountToHardware` below); doing it
 * implicitly here would be far too subtle to reason about at a call site that
 * just wanted to write a list of accounts.
 */
const resolveDuplicateAccounts = (
    accounts: readonly WalletAccount[],
): WalletAccount[] => {
    const resolved: WalletAccount[] = []
    const resolvedAddresses: ChainAddress[][] = []

    for (const account of accounts) {
        const addresses = chainAddressesOf(account)
        let position = -1
        let shared: Optional<ChainAddress>
        for (const [index, existing] of resolvedAddresses.entries()) {
            shared = sharedChainAddress(addresses, existing)
            if (shared) {
                position = index
                break
            }
        }
        if (position === -1 || !shared) {
            resolved.push(account)
            resolvedAddresses.push(addresses)
            continue
        }
        if (
            duplicateRankOn(shared.chainId, account) >
            duplicateRankOn(shared.chainId, resolved[position])
        ) {
            resolved[position] = account
            resolvedAddresses[position] = addresses
        }
    }

    return resolved
}

type AccountListState = Pick<
    AccountsState,
    | 'accounts'
    | 'connectionRevokedThrough'
    | 'selectedAccountId'
    | 'manualAccountOrder'
    | 'launchAccountMode'
    | 'launchAccountId'
>

/**
 * The state a write of `list` over `state` leaves. Every account write goes
 * through here, so duplicates by chain address are resolved (`duplicateRank`)
 * and every account leaves with a name; callers that must surface a duplicate
 * throw before reaching it.
 */
const withAccountList = (
    state: AccountsState,
    list: readonly WalletAccount[],
    revokedConnectionAddresses?: readonly string[],
): AccountListState => {
    const accounts = withAccountNames(resolveDuplicateAccounts(list))
    const revokedThrough = state.connectionRevokedThrough
    const now = Date.now()
    // A cutoff ahead of a clock since corrected backwards would revoke the
    // re-added account's fresh grants. Keying checks each address's checksum
    // and every account write lands here, so accounts are only keyed when
    // some cutoff is ahead.
    const clampedConnections = Object.values(revokedThrough).some(
        cutoff => cutoff > now,
    )
        ? accounts
              .flatMap(chainAddressesOf)
              .map(({ address }) => addressKeyOf(address))
              .filter(key => (revokedThrough[key] ?? 0) > now)
              .map(key => [key, now] as const)
        : []
    const revokedConnections =
        revokedConnectionAddresses?.map(address => {
            const key = addressKeyOf(address)
            return [key, Math.max(now, revokedThrough[key] ?? 0)] as const
        }) ?? []
    const connectionChanges = [...clampedConnections, ...revokedConnections]

    const accountIds = new Set(accounts.map(a => a.id))
    const keptOrder = state.manualAccountOrder.filter(id => accountIds.has(id))
    const appended = accounts
        .map(a => a.id)
        .filter(id => !keptOrder.includes(id))
    // A launch pin whose account is gone would leave the Launch Settings
    // screen pointing at nothing, so it reverts here rather than dangling
    // until the next cold start.
    const isPinGone =
        state.launchAccountMode === LaunchAccountModes.specific &&
        !accountIds.has(state.launchAccountId ?? '')

    return {
        accounts,
        connectionRevokedThrough:
            connectionChanges.length > 0
                ? {
                      ...revokedThrough,
                      ...Object.fromEntries(connectionChanges),
                  }
                : revokedThrough,
        selectedAccountId: accountIds.has(state.selectedAccountId ?? '')
            ? state.selectedAccountId
            : (accounts.at(0)?.id ?? null),
        manualAccountOrder: [...keptOrder, ...appended],
        launchAccountMode: isPinGone
            ? LaunchAccountModes.lastUsed
            : state.launchAccountMode,
        launchAccountId: isPinGone ? null : state.launchAccountId,
    }
}

/**
 * `accounts` with `account` written over each watch account that holds one of
 * its addresses. A new account takes the first one's place and id, and its name
 * when it has none, so a selection, order or launch pin naming the watch
 * account still points at the address. Chains `account` isn't on stay watched.
 */
export const withWatchReplaced = (
    accounts: readonly WalletAccount[],
    account: WalletAccount,
): { accounts: WalletAccount[]; written: WalletAccount } => {
    const isTakenFrom = (held: WalletAccount, chainId: ChainId): boolean => {
        const theirs = chainAccountOf(held, chainId)?.address
        const own = chainAccountOf(account, chainId)?.address
        return (
            theirs !== undefined &&
            own !== undefined &&
            isSameAddress(chainId, theirs, own)
        )
    }
    const isReplaced = (held: WalletAccount): boolean =>
        held.id !== account.id &&
        isWatchAccount(held) &&
        (Object.keys(held.chains) as ChainId[]).some(chainId =>
            isTakenFrom(held, chainId),
        )
    const place = accounts.some(({ id }) => id === account.id)
        ? undefined
        : accounts.find(isReplaced)
    const written = place
        ? {
              ...account,
              id: place.id,
              name: isUnnamed(account) ? place.name : account.name,
          }
        : account
    const stillWatched = (held: WalletAccount): WalletAccount[] => {
        const chains = Object.fromEntries(
            Object.entries(held.chains).filter(
                ([chainId]) => !isTakenFrom(held, chainId as ChainId),
            ),
        )
        if (Object.keys(chains).length === 0) return []
        const id = held === place ? generateOrderedUniqueId() : held.id
        return [{ ...held, id, chains }]
    }
    const next = accounts.flatMap(held => {
        if (held === place) return [written, ...stillWatched(held)]
        if (held.id === account.id) return [account]
        return isReplaced(held) ? stillWatched(held) : [held]
    })
    return {
        accounts: next.includes(written) ? next : [...next, written],
        written,
    }
}

/** The account that keeps `address` from being added; a watch account doesn't
 *  when the caller replaces it. */
export const blockingHolder = (
    accounts: readonly WalletAccount[],
    scope: ChainScope,
    address: string,
    replacesWatch: Optional<boolean>,
): Optional<WalletAccount> => {
    const holder = findAddressHolder(accounts, scope, address)
    return holder && replacesWatch && isWatchAccount(holder)
        ? undefined
        : holder
}

const withoutLocalKey = ({
    address,
    enabledAt,
    enabledBy,
}: ChainAccount): ChainAccount => ({
    address,
    ...(enabledBy !== undefined ? { enabledAt, enabledBy } : {}),
})

const withoutLocalKeys = (chains: AccountChains): AccountChains =>
    Object.fromEntries(
        Object.entries(chains).map(([id, entry]) => [
            id,
            entry ? withoutLocalKey(entry) : entry,
        ]),
    )

/**
 * The account rebound to the hardware wallet, keeping its id, name and chain
 * entries; `chainId` is the chain the device proved its address on.
 */
const rebindToHardware = (
    current: WalletAccount,
    details: HardwareWalletDetails,
    chainId: ChainId,
): Optional<WalletAccount> => {
    if (!chainAccountOf(current, chainId)) return undefined
    const { accountIndex, ...device } = details
    return buildAccount({
        id: current.id,
        name: current.name,
        custody: { kind: 'hardware', device, accountIndex },
        chainId,
        chains: withoutLocalKeys(current.chains),
    })
}

// The device that just proved the seed is the one a later connect can reach:
// a web USB id names a model, so a joined account keeping another model's id
// would not find it.
const boundToDevice = (
    holder: HardwareWalletAccount,
    {
        manufacturer,
        deviceId,
        deviceName,
        transportType,
    }: HardwareWalletDetails,
): HardwareWalletAccount => ({
    ...holder,
    custody: {
        ...holder.custody,
        device: { manufacturer, deviceId, deviceName, transportType },
    },
})

/** `holder` with `source`'s entries, keyless, on the chains it has none of. */
const withEntriesOf = (
    holder: WalletAccount,
    source: WalletAccount,
): WalletAccount => {
    const chains: AccountChains = { ...holder.chains }
    for (const [id, entry] of Object.entries(withoutLocalKeys(source.chains))) {
        const chainId = id as ChainId
        if (entry && !chains[chainId]) chains[chainId] = entry
    }
    return { ...holder, chains }
}

/** Removes a KMS entry no account references; a failure is logged so the caller's own error is the one thrown. */
const removeUnreferencedKey = async (
    accounts: readonly WalletAccount[],
    keyPairId: string,
): Promise<void> => {
    if (isKeyReferenced(accounts, keyPairId)) return
    try {
        await getProvider().key.store.remove(keyPairId)
    } catch (error) {
        logger.warn('Could not remove an unreferenced imported key', { error })
    }
}

const assertExpectedAddress = (
    chainId: ChainId,
    derived: string,
    expected: Optional<string>,
): void => {
    if (expected !== undefined && !isSameAddress(chainId, derived, expected)) {
        throw new AddressMismatchError(expected, derived)
    }
}

// Structural over the union of keys (all scalar) so a future device field
// can't silently skip a re-bind by being left out of a hand-listed check.
const sameDevice = (
    a: Record<string, unknown>,
    b: Record<string, unknown>,
): boolean =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].every(
        key => a[key] === b[key],
    )

const holdsAddressOn = (
    accounts: readonly WalletAccount[],
    address: string,
    chainId: ChainId,
): boolean =>
    accounts.some(account => {
        const held = chainAccountOf(account, chainId)?.address
        return held !== undefined && isSameAddress(chainId, held, address)
    })

const scopeOn = (chainId: ChainId): ChainScope => ({
    chainId,
    networkId: selectChainNetworkId(useNetworkStore.getState(), chainId),
})

const enabledDescriptors = (account: WalletAccount): ChainDescriptor[] =>
    getProvider()
        .chains.list()
        .filter(({ id }) => chainAccountOf(account, id) !== undefined)

/** The key a standalone account signs with in each family it is enabled in. */
const standaloneKeysByFamily = (
    account: WalletAccount,
    enabled: readonly ChainDescriptor[],
): Map<ChainFamily, string> => {
    const keys = new Map<ChainFamily, string>()
    for (const { id, family } of enabled) {
        const keyPairId = signingKeyOn(account, id)
        if (keyPairId !== undefined && !keys.has(family)) {
            keys.set(family, keyPairId)
        }
    }
    return keys
}

const firstHeldAddress = (account: WalletAccount): Optional<string> =>
    CHAIN_IDS.map(id => chainAccountOf(account, id)?.address).find(
        address => address !== undefined,
    )

/** The entry the account's custody gives it on `chainId`, without writing it. */
const resolveChainEntry = async (
    account: WalletAccount,
    chainId: ChainId,
    { deviceAddress, claimOwner }: EnableChainOptions = {},
): Promise<ChainAccount> => {
    const { networkId } = scopeOn(chainId)
    const { custody } = account
    if (custody.kind === 'local' && custody.seed === 'bip39') {
        const scheme = seedMintableScheme(chainId)
        const walletId = seedOf(account)
        if (scheme === undefined || walletId === undefined) {
            throw new WalletCannotDeriveError(walletId ?? account.id, chainId)
        }
        const { address, keyPairId } = await deriveHdKeyForAccount(
            chainId,
            walletId,
            custody.hd,
            { scheme, networkId },
            claimOwner,
        )
        return { address, keyPairId }
    }
    if (custody.kind === 'local' && custody.seed === null) {
        const enabled = enabledDescriptors(account)
        const { family } = getChainDescriptor(chainId)
        const scheme = standaloneKeySchemes(enabled).get(family)
        const keyPairId = standaloneKeysByFamily(account, enabled).get(family)
        const publicKey =
            keyPairId === undefined
                ? undefined
                : kmsCore.getKey(keyPairId)?.publicKey
        if (scheme === undefined || keyPairId === undefined || !publicKey) {
            throw new ChainNotEligibleError(account.id, chainId)
        }
        return {
            address: addressCodecs
                .get(chainId)
                .fromPublicKey(publicKey, { scheme, networkId }),
            keyPairId,
        }
    }
    if (custody.kind === 'hardware' && deviceAddress === undefined) {
        throw new DeviceAddressRequiredError(chainId)
    }
    const heldAddressOf = () => {
        switch (custody.kind) {
            case 'hardware': {
                return deviceAddress
            }
            case 'watch': {
                return firstHeldAddress(account)
            }
            default: {
                return undefined
            }
        }
    }
    const held = heldAddressOf()
    const codec = addressCodecs.get(chainId)
    if (held === undefined || !codec.isValid(held, networkId)) {
        throw new ChainNotEligibleError(account.id, chainId)
    }
    return { address: codec.normalize(held) }
}

type ProbedChains = {
    active: Map<ChainId, ChainAccount>
    /** Keys derived for chains that turned out inactive; removed once nothing references them. */
    unusedKeys: string[]
}

/**
 * Resolves the account's entry on each chain and asks that chain whether the
 * address has any activity. A chain with no accounts adapter, or whose entry
 * can't be resolved, reads as inactive; the adapter probe never rejects.
 */
const probeChainEntries = async (
    account: WalletAccount,
    chainIds: readonly ChainId[],
): Promise<ProbedChains> => {
    const probed = await Promise.all(
        chainIds.map(async chainId => {
            if (!accountsChainAdapters.has(chainId)) return undefined
            let entry: ChainAccount
            try {
                entry = await resolveChainEntry(account, chainId)
            } catch (error) {
                logger.warn('Could not resolve an address to probe', {
                    chainId,
                    error,
                })
                return undefined
            }
            // A probe that couldn't be made reads as inactive rather than
            // losing every other chain's answer.
            const activity = await accountsChainAdapters
                .get(chainId)
                .checkActivity([entry.address], scopeOn(chainId))
                .catch(() => new Map<string, boolean>())
            return {
                chainId,
                entry,
                isActive: activity.get(entry.address) === true,
            }
        }),
    )
    const active = new Map<ChainId, ChainAccount>()
    const unusedKeys: string[] = []
    for (const result of probed) {
        if (!result) continue
        if (result.isActive) {
            active.set(result.chainId, result.entry)
        } else if (result.entry.keyPairId !== undefined) {
            unusedKeys.push(result.entry.keyPairId)
        }
    }
    return { active, unusedKeys }
}

/**
 * `draft` with every active eligible chain enabled as `'discovery'`, the
 * chain it was imported on included. That chain stays only when it is active
 * or nothing else is. Skipped when that chain is the only eligible one, so a
 * single-chain build makes no extra network call. A chain whose address
 * another account already holds is left off.
 */
const withDiscoveredChains = async (
    draft: WalletAccount,
    accounts: readonly WalletAccount[],
    importChainId: ChainId,
): Promise<{ account: WalletAccount; unusedKeys: string[] }> => {
    const eligible = eligibleChainsInFamily(draft)
    if (eligible.length < 2) return { account: draft, unusedKeys: [] }
    const { active, unusedKeys } = await probeChainEntries(draft, eligible)
    const enabledAt = Date.now()
    const chains: AccountChains = { ...draft.chains }
    let hasDiscoveredOtherChain = false
    for (const [chainId, entry] of active) {
        const own = chainAccountOf(draft, chainId)
        if (own) {
            chains[chainId] = { ...own, enabledAt, enabledBy: 'discovery' }
        } else if (!holdsAddressOn(accounts, entry.address, chainId)) {
            chains[chainId] = withEnablement(entry, 'discovery', enabledAt)
            hasDiscoveredOtherChain = true
        }
    }
    if (hasDiscoveredOtherChain && !active.has(importChainId)) {
        delete chains[importChainId]
    }
    return { account: { ...draft, chains }, unusedKeys }
}

const removeUnreferencedKeys = async (
    accounts: readonly WalletAccount[],
    keyPairIds: readonly string[],
): Promise<void> => {
    for (const keyPairId of new Set(keyPairIds)) {
        await removeUnreferencedKey(accounts, keyPairId)
    }
}

/**
 * Removes each key no stored account references and no running flow claims:
 * every flow deriving a key for an account claims it, as it stores the account
 * only after deriving.
 */
export const removeUnclaimedKeys = (
    keyPairIds: readonly string[],
): Promise<void> =>
    removeUnreferencedKeys(
        useAccountsStore.getState().accounts,
        keyPairIds.filter(id => !isKeyClaimed(id)),
    )

/**
 * `draft` with an entry, enabled as `'created'`, on each default chain it is
 * eligible for and lacks. A chain whose entry can't be resolved, or whose
 * address another account holds, is left off; the draft is never written.
 */
export const withDefaultChains = <A extends WalletAccount>(
    draft: A,
): Promise<A> => withCreatedChains(draft, defaultChains(draft))

/**
 * `draft` on just the listed chains it is eligible for: one it lacks is added
 * as `withDefaultChains` adds it, and an entry not listed is dropped, its key
 * removed unless an account still signs with it. The draft is never written.
 */
export const withSelectedChains = async <A extends WalletAccount>(
    draft: A,
    chainIds: readonly ChainId[],
): Promise<A> => {
    const eligible = new Set(eligibleChains(draft))
    // Added before dropping: EVM chains share a key, so dropping first would
    // remove a key a kept chain is about to derive again.
    const added = await withCreatedChains(
        draft,
        chainIds.filter(chainId => eligible.has(chainId)),
    )
    const chains: AccountChains = {}
    const droppedKeys: string[] = []
    for (const [chainId, entry] of Object.entries(added.chains)) {
        if (!entry) continue
        if (chainIds.includes(chainId as ChainId)) {
            chains[chainId as ChainId] = entry
        } else if (entry.keyPairId !== undefined) {
            droppedKeys.push(entry.keyPairId)
        }
    }
    const account = { ...added, chains }
    await removeUnreferencedKeys(
        [...useAccountsStore.getState().accounts, account],
        droppedKeys,
    )
    return account
}

const withCreatedChains = async <A extends WalletAccount>(
    draft: A,
    chainIds: readonly ChainId[],
): Promise<A> => {
    const missing = chainIds.filter(chainId => !chainAccountOf(draft, chainId))
    if (missing.length === 0) return draft
    const chains: AccountChains = { ...draft.chains }
    const unusedKeys: string[] = []
    const enabledAt = Date.now()
    for (const chainId of missing) {
        let entry: ChainAccount
        try {
            entry = await resolveChainEntry(draft, chainId)
        } catch (error) {
            logger.warn('Could not add a default chain', { chainId, error })
            continue
        }
        const { accounts } = useAccountsStore.getState()
        if (holdsAddressOn(accounts, entry.address, chainId)) {
            if (entry.keyPairId !== undefined) unusedKeys.push(entry.keyPairId)
            continue
        }
        chains[chainId] = withEnablement(entry, 'created', enabledAt)
    }
    const account = { ...draft, chains }
    await removeUnreferencedKeys(
        [...useAccountsStore.getState().accounts, account],
        unusedKeys,
    )
    return account
}

/**
 * Binds `current` to the device at `details`. Its entries join the hardware
 * account `joinId` when that account is a join candidate at `details`'
 * position on none of `current`'s chains, that account binds to `details`'
 * device, and `current` goes, so one device position stays one account.
 * Otherwise `current` rebinds in place: a position
 * can hold several seeds, so only a caller that read the joined account's
 * address off the device may name it.
 */
const moveToHardware = (
    get: StoreApi<AccountsState>['getState'],
    set: StoreApi<AccountsState>['setState'],
    current: WalletAccount,
    details: HardwareWalletDetails,
    chainId: ChainId,
    joinId: Optional<string>,
): boolean => {
    if (!chainAccountOf(current, chainId)) return false
    const { accounts, selectedAccountId } = get()
    const holder =
        joinId === undefined
            ? undefined
            : hardwareJoinCandidates(
                  accounts.filter(account => account.id !== current.id),
                  details,
                  Object.keys(current.chains) as ChainId[],
              ).find(account => account.id === joinId)
    if (holder) {
        const merged = withEntriesOf(boundToDevice(holder, details), current)
        get().setAccounts(
            accounts.flatMap(account =>
                account.id === current.id
                    ? []
                    : [account.id === holder.id ? merged : account],
            ),
        )
        if (selectedAccountId === current.id) {
            set({ selectedAccountId: holder.id })
        }
        return true
    }
    const rebound = rebindToHardware(current, details, chainId)
    if (!rebound) return false
    set({
        accounts: accounts.map(account =>
            account.id === current.id ? rebound : account,
        ),
    })
    return true
}

const accountQueues = new Map<string, Promise<unknown>>()

/**
 * Runs one chain change at a time per account. A probe drops the keys it
 * derived for inactive chains; run beside an enable that derives the same
 * key, it could drop that key before the enable's entry references it.
 */
const queuedFor = <T>(accountId: string, run: () => Promise<T>): Promise<T> => {
    const queued = (accountQueues.get(accountId) ?? Promise.resolve())
        .catch(() => undefined)
        .then(run)
    accountQueues.set(accountId, queued)
    void queued
        .catch(() => undefined)
        .finally(() => {
            if (accountQueues.get(accountId) === queued) {
                accountQueues.delete(accountId)
            }
        })
    return queued
}

const findAccountById = (
    accounts: readonly WalletAccount[],
    accountId: string,
): WalletAccount => {
    const account = accounts.find(a => a.id === accountId)
    if (!account) throw new AccountNotFoundError(accountId)
    return account
}

const withChainEntry = (
    accounts: readonly WalletAccount[],
    accountId: string,
    additions: AccountChains,
): WalletAccount[] =>
    accounts.map(account =>
        account.id === accountId
            ? { ...account, chains: { ...account.chains, ...additions } }
            : account,
    )

let settleAccountsHydration: () => void = () => {}
const accountsHydrationSettled = new Promise<void>(resolve => {
    settleAccountsHydration = resolve
})

// The persisted blob could not be read or kept, so the core drops every write
// to it. An account added meanwhile would show until the next launch, then
// vanish. Each hydration decides again.
let isWriteBlocked = false

/** True when the last hydration threw, or could not read or keep the stored blob. */
export const isAccountsStoreWriteBlocked = (): boolean => isWriteBlocked

/**
 * Whether what the store holds may decide a deletion. A failed hydration
 * leaves the defaults in place with `hasHydrated()` true, which would read as
 * a wallet that uses no key or seed.
 */
export const isAccountsStoreTrustedForDeletion = (): boolean =>
    useAccountsStore.persist.hasHydrated() && !isWriteBlocked

/**
 * Writes the list `compose` builds from the one held at the time of the write,
 * so no add can be composed from a stale read.
 */
const writeAccounts = (
    set: StoreApi<AccountsState>['setState'],
    compose: (held: readonly WalletAccount[]) => readonly WalletAccount[],
    revokedConnectionAddresses?: readonly string[],
): void => {
    let written: WalletAccount[] = []
    set(state => {
        const next = withAccountList(
            state,
            compose(state.accounts),
            revokedConnectionAddresses,
        )
        if (isWriteBlocked) {
            const heldIds = new Set(state.accounts.map(a => a.id))
            if (next.accounts.some(a => !heldIds.has(a.id))) {
                throw new AccountsStorageUnavailableError()
            }
        }
        written = next.accounts
        return next
    })
    useAccountRemovalTombstoneStore.getState().forgetReferencedBy(written)
}

const initialState = {
    accounts: [] as WalletAccount[],
    selectedAccountId: null as Nullable<string>,
    sortMode: 'manual' as AccountSortMode,
    manualAccountOrder: [] as string[],
    launchAccountMode: LaunchAccountModes.lastUsed as LaunchAccountMode,
    launchAccountId: null as Nullable<string>,
    authorities: {} as RecordedAuthorities,
    unscopedAuthorities: {} as Record<string, string>,
    connectionRevokedThrough: {} as Record<string, number>,
    preservedRecords: [] as PreservedAccountRecord[],
}

export const useAccountsStore: UseBoundStore<
    WithPersist<StoreApi<AccountsState>, unknown>
> = create<AccountsState>()(
    guardedPersist(
        (set, get) => ({
            ...initialState,
            getSelectedAccount: () => {
                const { accounts, selectedAccountId } = get()

                if (!selectedAccountId) {
                    return null
                }
                return accounts.find(a => a.id === selectedAccountId) ?? null
            },
            setAccounts: (accounts, revokedConnectionAddresses) => {
                writeAccounts(set, () => accounts, revokedConnectionAddresses)
            },
            addAccount: (account: WalletAccount) => {
                writeAccounts(set, held => {
                    const candidate = chainAddressesOf(account)
                    for (const existing of held) {
                        const shared = sharedChainAddress(
                            candidate,
                            chainAddressesOf(existing),
                        )
                        if (shared !== undefined) {
                            throw new DuplicateAccountError(
                                shared.address,
                                existing,
                            )
                        }
                    }
                    return [...held, account]
                })
                return findAccountById(get().accounts, account.id)
            },
            addAccounts: (accounts: readonly WalletAccount[]) => {
                if (accounts.length === 0) return
                writeAccounts(set, held => [...held, ...accounts])
            },
            writeAccountOverWatch: (account: WalletAccount) => {
                let writtenId = account.id
                writeAccounts(set, held => {
                    const { accounts, written } = withWatchReplaced(
                        held,
                        account,
                    )
                    writtenId = written.id
                    return accounts
                })
                return findAccountById(get().accounts, writtenId)
            },
            importAccountFromPrivateKey: async (
                chainId: ChainId,
                privateKey: Uint8Array,
                name?: string,
                expectedAddress?: string,
                options = {},
            ) => {
                const {
                    enabledBy,
                    shouldDiscover = true,
                    replacesWatch,
                } = options
                try {
                    const scheme = canImportRawKey(chainId)
                        ? getChainDescriptor(chainId).signing.rawKeySchemes[0]
                        : undefined
                    if (!scheme) throw new RawKeyImportUnsupportedError(chainId)
                    const networkId = selectChainNetworkId(
                        useNetworkStore.getState(),
                        chainId,
                    )
                    const { keyPairId, address } = await keyDerivations
                        .get(chainId)
                        .importRawKey(kmsCore, privateKey, {
                            scheme,
                            networkId,
                        })
                    try {
                        assertExpectedAddress(chainId, address, expectedAddress)
                        const { accounts } = get()
                        const holder = blockingHolder(
                            accounts,
                            { chainId, networkId },
                            address,
                            replacesWatch,
                        )
                        if (holder)
                            throw new DuplicateAccountError(address, holder)
                        const keyHolder = accounts.find(
                            account =>
                                account.custody.kind === 'local' &&
                                account.custody.seed === null &&
                                isKeyReferenced([account], keyPairId),
                        )
                        if (keyHolder) {
                            return await get().enableChain(
                                keyHolder.id,
                                chainId,
                                enabledBy ?? 'user',
                                { replacesWatch },
                            )
                        }
                        const draft = buildAccount({
                            name,
                            custody: { kind: 'local', seed: null },
                            chainId,
                            chains: { [chainId]: { address, keyPairId } },
                            enabledBy: enabledBy ?? 'created',
                        })
                        const { account, unusedKeys } = shouldDiscover
                            ? await withDiscoveredChains(
                                  draft,
                                  accounts,
                                  chainId,
                              )
                            : { account: draft, unusedKeys: [] }
                        const stored = replacesWatch
                            ? get().writeAccountOverWatch(account)
                            : get().addAccount(account)
                        await removeUnreferencedKeys(get().accounts, unusedKeys)
                        return stored
                    } catch (error) {
                        await removeUnreferencedKey(get().accounts, keyPairId)
                        throw error
                    }
                } finally {
                    zeroBytes(privateKey)
                }
            },
            importWatchAccount: async (
                chainId: ChainId,
                address: string,
                name?: string,
            ) => {
                const scope = scopeOn(chainId)
                const codec = addressCodecs.get(chainId)
                if (!codec.isValid(address, scope.networkId)) {
                    throw new InvalidChainAddressError(chainId)
                }
                const normalized = codec.normalize(address)
                const { accounts } = get()
                const holder = findAddressHolder(accounts, scope, normalized)
                if (holder) throw new DuplicateAccountError(normalized, holder)
                const watcher = accounts.find(account => {
                    if (account.custody.kind !== 'watch') return false
                    const held = firstHeldAddress(account)
                    return (
                        held !== undefined &&
                        eligibleChains(account).includes(chainId) &&
                        isSameAddress(chainId, held, normalized)
                    )
                })
                if (watcher) {
                    return get().enableChain(watcher.id, chainId, 'user')
                }
                const draft = buildAccount({
                    name,
                    custody: { kind: 'watch' },
                    chainId,
                    chains: { [chainId]: { address: normalized } },
                })
                const { account } = await withDiscoveredChains(
                    draft,
                    accounts,
                    chainId,
                )
                return get().addAccount(account)
            },
            enableChain: (accountId, chainId, enabledBy, options) =>
                queuedFor(accountId, async () => {
                    const account = findAccountById(get().accounts, accountId)
                    if (chainAccountOf(account, chainId)) return account
                    if (!eligibleChains(account).includes(chainId)) {
                        throw new ChainNotEligibleError(accountId, chainId)
                    }
                    const entry = await resolveChainEntry(
                        account,
                        chainId,
                        options,
                    )
                    try {
                        assertExpectedAddress(
                            chainId,
                            entry.address,
                            options?.expectedAddress,
                        )
                        // Read after the derivation: the store can change across the await.
                        const { accounts } = get()
                        const current = findAccountById(accounts, accountId)
                        if (chainAccountOf(current, chainId)) return current
                        const holder = blockingHolder(
                            accounts,
                            scopeOn(chainId),
                            entry.address,
                            options?.replacesWatch,
                        )
                        if (holder) {
                            throw new DuplicateAccountError(
                                entry.address,
                                holder,
                            )
                        }
                        return get().writeAccountOverWatch({
                            ...current,
                            chains: {
                                ...current.chains,
                                [chainId]: withEnablement(entry, enabledBy),
                            },
                        })
                    } catch (error) {
                        if (entry.keyPairId !== undefined) {
                            await removeUnreferencedKey(
                                get().accounts,
                                entry.keyPairId,
                            )
                        }
                        throw error
                    }
                }),
            disableChains: (accountId, chainIds) =>
                queuedFor(accountId, async () => {
                    const { accounts } = get()
                    const account = findAccountById(accounts, accountId)
                    const chains: AccountChains = {}
                    const droppedKeys: string[] = []
                    for (const [chainId, entry] of Object.entries(
                        account.chains,
                    )) {
                        if (!entry) continue
                        if (!chainIds.includes(chainId as ChainId)) {
                            chains[chainId as ChainId] = entry
                        } else if (entry.keyPairId !== undefined) {
                            droppedKeys.push(entry.keyPairId)
                        }
                    }
                    if (Object.keys(chains).length === 0) {
                        throw new LastChainRemovalError(accountId)
                    }
                    const next = { ...account, chains }
                    get().setAccounts(
                        accounts.map(held =>
                            held.id === accountId ? next : held,
                        ),
                    )
                    await removeUnreferencedKeys(get().accounts, droppedKeys)
                    return next
                }),
            discoverChains: (accountId: string) =>
                queuedFor(accountId, async () => {
                    try {
                        const account = findAccountById(
                            get().accounts,
                            accountId,
                        )
                        if (account.custody.kind === 'hardware') return []
                        const candidates = eligibleChainsInFamily(
                            account,
                        ).filter(chainId => !chainAccountOf(account, chainId))
                        if (candidates.length === 0) return []
                        const { active, unusedKeys } = await probeChainEntries(
                            account,
                            candidates,
                        )
                        const { accounts } = get()
                        const current = accounts.find(a => a.id === accountId)
                        const enabledAt = Date.now()
                        const additions: AccountChains = {}
                        for (const [chainId, entry] of active) {
                            if (
                                current &&
                                !chainAccountOf(current, chainId) &&
                                !holdsAddressOn(
                                    accounts,
                                    entry.address,
                                    chainId,
                                )
                            ) {
                                additions[chainId] = withEnablement(
                                    entry,
                                    'discovery',
                                    enabledAt,
                                )
                            } else if (entry.keyPairId !== undefined) {
                                unusedKeys.push(entry.keyPairId)
                            }
                        }
                        const enabled = Object.keys(additions) as ChainId[]
                        if (enabled.length > 0) {
                            get().setAccounts(
                                withChainEntry(accounts, accountId, additions),
                            )
                        }
                        await removeUnreferencedKeys(get().accounts, unusedKeys)
                        return enabled
                    } catch (error) {
                        logger.warn('Chain discovery failed', {
                            accountId,
                            error,
                        })
                        return []
                    }
                }),
            discoverWalletAccounts: (walletId, options = {}) =>
                queuedFor(`wallet:${walletId}`, () =>
                    trackWalk(async () => {
                        let probed: ProbedHdIndex[] = []
                        const eligible = hdDiscoveryChains()
                        // A retry names chains from an earlier walk; one
                        // switched off since is no longer walked.
                        const chainIds = options.chainIds
                            ? eligible.filter(chainId =>
                                  options.chainIds?.includes(chainId),
                              )
                            : eligible
                        const tracker = createWalletDiscoveryTracker({
                            chainIds,
                            onProgress: options.onProgress,
                            isHeld: ({ index, derived }) =>
                                hdHolderAt(
                                    get().accounts,
                                    walletId,
                                    index,
                                    derived,
                                ) !== undefined,
                        })
                        let isWalkIncomplete = false
                        let reachedLimits: HdIndexLimit[] = []
                        // Only the probes read the root key; the adds derive
                        // through the keystore, so it is zeroed before them.
                        try {
                            probed = await discoverWalletActivity({
                                walletId,
                                chainIds,
                                onUnusedKeys: removeUnclaimedKeys,
                                onProbeSettled: tracker.onProbeSettled,
                                onBatchProbed: tracker.onBatchProbed,
                                onFound: tracker.onFound,
                                signal: options.signal,
                                rootKey: options.rootKey,
                                extendLimits: options.extendLimits,
                                onLimitReached: limits => {
                                    reachedLimits = limits
                                },
                                heldIndexes: get().accounts.flatMap(account =>
                                    seedOf(account) === walletId
                                        ? (hdIndexOf(account) ?? [])
                                        : [],
                                ),
                            })
                        } catch (error) {
                            isWalkIncomplete = true
                            logger.warn('Wallet discovery failed', { error })
                        } finally {
                            zeroBytes(options.rootKey)
                        }
                        // Only a cancel that cut the walk short stops the
                        // scan; one landing during the adds below finished it.
                        const isCancelled = options.signal?.aborted === true
                        const declined = new Set(
                            (options.declinedIndexes ?? []).map(hdPathKey),
                        )
                        const changedIds = new Set<string>()
                        const createdIds = new Set<string>()
                        const walkClaims = {}
                        for (const { index, derived, active } of probed) {
                            const additions = declined.has(hdPathKey(index))
                                ? []
                                : (Object.entries(active) as [
                                      ChainId,
                                      ChainAccount,
                                  ][])
                            for (const [chainId, entry] of additions) {
                                const holder = hdHolderAt(
                                    get().accounts,
                                    walletId,
                                    index,
                                    derived,
                                )
                                const own =
                                    holder && chainAccountOf(holder, chainId)
                                if (holder && own) {
                                    // Marks the activity, so a later choice of
                                    // chains keeps this one.
                                    if (own.enabledBy !== 'discovery') {
                                        get().setAccounts(
                                            withChainEntry(
                                                get().accounts,
                                                holder.id,
                                                {
                                                    [chainId]: {
                                                        ...own,
                                                        enabledBy: 'discovery',
                                                    },
                                                },
                                            ),
                                        )
                                    }
                                    continue
                                }
                                try {
                                    const account = holder
                                        ? await get().enableChain(
                                              holder.id,
                                              chainId,
                                              'discovery',
                                              {
                                                  expectedAddress:
                                                      entry.address,
                                                  claimOwner: walkClaims,
                                              },
                                          )
                                        : await get().addChainAccount(
                                              walletId,
                                              chainId,
                                              index,
                                              undefined,
                                              entry.address,
                                              'discovery',
                                              walkClaims,
                                          )
                                    changedIds.add(account.id)
                                    if (!holder) createdIds.add(account.id)
                                } catch (error) {
                                    if (
                                        !(
                                            error instanceof
                                            DuplicateAccountError
                                        )
                                    ) {
                                        isWalkIncomplete = true
                                        logger.warn(
                                            'Could not add a discovered chain entry',
                                            {
                                                chainId,
                                                error,
                                            },
                                        )
                                    }
                                    // The failed add's own claim would keep the
                                    // key forever; another flow's claim must not.
                                    // An entry derived in memory has no id, but
                                    // the add saved its key all the same.
                                    const keyPairId = accountsChainAdapters
                                        .get(chainId)
                                        .hdKeyPairId(walletId, index)
                                    if (
                                        !isKeyClaimedByOthers(
                                            keyPairId,
                                            walkClaims,
                                        )
                                    ) {
                                        await removeUnreferencedKey(
                                            get().accounts,
                                            keyPairId,
                                        )
                                    }
                                }
                            }
                            await removeUnclaimedKeys(
                                Object.values(derived).flatMap(entry =>
                                    entry?.keyPairId ? [entry.keyPairId] : [],
                                ),
                            )
                        }
                        const failedChainIds =
                            tracker.failedChainIds(isCancelled)
                        return {
                            accounts: get().accounts.filter(account =>
                                changedIds.has(account.id),
                            ),
                            coverage: tracker.coverage(
                                failedChainIds,
                                isWalkIncomplete,
                            ),
                            createdAccountIds: [...createdIds],
                            failedChainIds,
                            isCancelled,
                            reachedLimits,
                        }
                    }),
                ),
            addChainAccount: async (
                walletId,
                chainId,
                index,
                name,
                expectedAddress,
                enabledBy = 'created',
                claimOwner,
                replacesWatch,
            ) => {
                const scheme = seedMintableScheme(chainId)
                if (
                    scheme === undefined ||
                    !canDerive(get().accounts, walletId, chainId)
                ) {
                    throw new WalletCannotDeriveError(walletId, chainId)
                }
                const networkId = selectChainNetworkId(
                    useNetworkStore.getState(),
                    chainId,
                )
                const { address, keyPairId } = await deriveHdKeyForAccount(
                    chainId,
                    walletId,
                    index,
                    { scheme, networkId },
                    claimOwner,
                )

                assertExpectedAddress(chainId, address, expectedAddress)

                // Read after the derivation: the store can change across the await.
                const { accounts } = get()
                const addressHolder = blockingHolder(
                    accounts,
                    { chainId, networkId },
                    address,
                    replacesWatch,
                )
                if (addressHolder) {
                    throw new DuplicateAccountError(address, addressHolder)
                }

                const entry = withEnablement({ address, keyPairId }, enabledBy)
                const holder = findPathHolder(accounts, walletId, index)
                if (!holder) {
                    const account = buildAccount({
                        name,
                        custody: {
                            kind: 'local',
                            seed: 'bip39',
                            hd: {
                                account: index.account,
                                keyIndex: index.keyIndex,
                            },
                        },
                        chainId,
                        chains: { [chainId]: entry },
                    })
                    return replacesWatch
                        ? get().writeAccountOverWatch(account)
                        : get().addAccount(account)
                }
                const existing = chainAccountOf(holder, chainId)
                if (existing) {
                    throw new DuplicateAccountError(existing.address, holder)
                }
                return get().writeAccountOverWatch({
                    ...holder,
                    chains: { ...holder.chains, [chainId]: entry },
                })
            },
            addHardwareChainAccount: (
                details,
                chainId,
                address,
                name,
                enabledBy = 'created',
                joinId,
            ) => {
                const scope = scopeOn(chainId)
                const codec = addressCodecs.get(chainId)
                if (!codec.isValid(address, scope.networkId)) {
                    throw new InvalidChainAddressError(chainId)
                }
                const normalized = codec.normalize(address)
                const { accounts } = get()
                const current = findHardwareHolder(
                    accounts.filter(account => {
                        const held = chainAccountOf(account, chainId)
                        return (
                            held !== undefined &&
                            isSameAddress(chainId, held.address, normalized)
                        )
                    }),
                    details,
                )
                if (current) return current
                const addressHolder = findAddressHolder(
                    accounts,
                    scope,
                    normalized,
                )
                if (addressHolder) {
                    throw new DuplicateAccountError(normalized, addressHolder)
                }
                const holder =
                    joinId === undefined
                        ? undefined
                        : hardwareJoinCandidates(accounts, details, [
                              chainId,
                          ]).find(account => account.id === joinId)
                const entry = withEnablement({ address: normalized }, enabledBy)
                if (!holder) {
                    const { accountIndex, ...device } = details
                    const account = buildAccount({
                        name,
                        custody: { kind: 'hardware', device, accountIndex },
                        chainId,
                        chains: { [chainId]: entry },
                    })
                    return get().addAccount(account)
                }
                const updated = {
                    ...boundToDevice(holder, details),
                    chains: { ...holder.chains, [chainId]: entry },
                }
                get().setAccounts(
                    accounts.map(a => (a.id === holder.id ? updated : a)),
                )
                return updated
            },
            setSelectedAccountId: (id: Nullable<string>) => {
                const accounts = get().accounts
                if (id && !accounts.some(a => a.id === id)) {
                    logger.warn(
                        'Attempted to select an account that is not in the accounts list',
                        { accountId: id },
                    )
                    return
                }
                set({ selectedAccountId: id })
            },
            setSortMode: (mode: AccountSortMode) => {
                set({ sortMode: mode })
            },
            setLaunchAccountPreference: (
                mode: LaunchAccountMode,
                id?: Nullable<string>,
            ) => {
                if (mode === LaunchAccountModes.lastUsed) {
                    set({
                        launchAccountMode: mode,
                        launchAccountId: null,
                    })
                    return
                }

                const accounts = get().accounts
                if (!id || !accounts.some(a => a.id === id)) {
                    logger.warn(
                        'Attempted to pin a launch account that is not in the accounts list',
                        { accountId: id },
                    )
                    return
                }
                set({ launchAccountMode: mode, launchAccountId: id })
            },
            applyLaunchAccountPreference: () => {
                const { launchAccountMode, launchAccountId, accounts } = get()
                if (launchAccountMode !== LaunchAccountModes.specific) return
                if (!accounts.some(a => a.id === launchAccountId)) return
                set({ selectedAccountId: launchAccountId })
            },
            setManualAccountOrder: (order: string[]) => {
                set({ manualAccountOrder: order })
            },
            addDelegatedWatchAccounts: (
                sourceAddress: string,
                addresses: string[],
                scope: ChainScope,
            ) => {
                if (addresses.length === 0) return 0

                const current = get().accounts
                const { chainId } = scope
                const newAddresses = addresses.filter(
                    address => !holdsAddressOn(current, address, chainId),
                )
                if (newAddresses.length === 0) return 0

                const watchAccounts = newAddresses.map(address =>
                    buildAccount({
                        custody: { kind: 'watch' },
                        chainId,
                        chains: { [chainId]: { address } },
                    }),
                )
                const adapter = accountsChainAdapters.get(chainId)
                const key = toScopeKey(scope)
                useAccountChainStateStore.getState().fillAccountChainStates({
                    [key]: Object.fromEntries(
                        newAddresses.map(address => [
                            address,
                            adapter.toChainState({
                                authorityAddress: sourceAddress,
                            }),
                        ]),
                    ),
                })

                get().addAccounts(watchAccounts)
                get().recordAuthorities({
                    [key]: Object.fromEntries(
                        newAddresses.map(address => [address, sourceAddress]),
                    ),
                })
                return watchAccounts.length
            },
            recordAuthorities: (incoming: RecordedAuthorities) => {
                set({
                    authorities: mergeAuthorities(get().authorities, incoming),
                })
            },
            settleAuthorities: (
                authorities: RecordedAuthorities,
                unscopedAuthorities: Record<string, string> = {},
            ) => {
                set({ authorities, unscopedAuthorities })
            },
            forgetAuthorities: (
                address: string,
                heldChainIds: readonly ChainId[] = [],
            ) => {
                const { authorities, unscopedAuthorities } = get()
                const next: RecordedAuthorities = {}
                let isChanged = address in unscopedAuthorities
                for (const [key, entries] of Object.entries(authorities) as [
                    keyof RecordedAuthorities,
                    Record<string, string>,
                ][]) {
                    const kept = heldChainIds.some(id =>
                        key.startsWith(`${id}/`),
                    )
                        ? entries
                        : withoutAddress(entries, address)
                    if (Object.keys(kept).length > 0) next[key] = kept
                    isChanged ||= kept !== entries
                }
                // A write saves the whole store, over what another extension
                // page may have just changed.
                if (!isChanged) return
                set({
                    authorities: next,
                    unscopedAuthorities: withoutAddress(
                        unscopedAuthorities,
                        address,
                    ),
                })
            },
            upgradeWatchAccountToHardware: (
                id: string,
                hardwareDetails: HardwareWalletDetails,
                chainId: ChainId,
                joinId?: string,
            ) => {
                const current = get().accounts.find(a => a.id === id)
                if (!current || !isWatchAccount(current)) return false
                return moveToHardware(
                    get,
                    set,
                    current,
                    hardwareDetails,
                    chainId,
                    joinId,
                )
            },
            updateHardwareDetails: (
                id: string,
                hardwareDetails: HardwareWalletDetails,
                chainId: ChainId,
                joinId?: string,
            ) => {
                const current = get().accounts.find(a => a.id === id)
                if (!current || !isHardwareWalletAccount(current)) return false

                const { accountIndex, ...device } = hardwareDetails
                const unchanged =
                    current.custody.accountIndex === accountIndex &&
                    sameDevice(current.custody.device, device)
                if (unchanged) return false

                return moveToHardware(
                    get,
                    set,
                    current,
                    hardwareDetails,
                    chainId,
                    joinId,
                )
            },
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            ...gateWritesOnHydration<AccountsState, unknown>(
                STORE_NAME,
                () => getProvider().keyValueStorage,
            ),
            version: STORE_VERSION,
            // `migrate` decodes records through the chain adapters, which
            // register after every module has evaluated: hydrating at import
            // would run it against an empty registry.
            skipHydration: true,
            migrate: migrateAccountsState,
            migrationCounts: (persisted, migrated, from) =>
                countAccountsMigration(
                    persisted,
                    migrated as PersistedAccountsState,
                    from,
                ),
            // Zustand calls this before the read, so a block set by the read
            // itself survives and an earlier one does not.
            onRehydrateStorage: () => {
                isWriteBlocked = false
                return (_state, error) => {
                    if (error) {
                        isWriteBlocked = true
                        logger.error(
                            'Accounts store hydration failed; the persisted state is left untouched',
                            { error },
                        )
                    }
                    settleAccountsHydration()
                }
            },
            onWritesBlocked: () => {
                isWriteBlocked = true
            },
            partialize: (state): PersistedAccountsState => ({
                accounts: state.accounts,
                selectedAccountId: state.selectedAccountId,
                sortMode: state.sortMode,
                manualAccountOrder: state.manualAccountOrder,
                launchAccountMode: state.launchAccountMode,
                launchAccountId: state.launchAccountId,
                authorities: state.authorities,
                unscopedAuthorities: state.unscopedAuthorities,
                connectionRevokedThrough: state.connectionRevokedThrough,
                preservedRecords: state.preservedRecords,
            }),
        },
    ),
)

/** Resolves after the first hydration attempt, even one that failed: `onFinishHydration` never fires then. */
export const whenAccountsHydrationSettled = (): Promise<void> =>
    accountsHydrationSettled

/** Called once the chain adapters are registered; until then the store holds its defaults. */
export const rehydrateAccountsStore = async (): Promise<void> => {
    await useAccountsStore.persist.rehydrate()
}

/**
 * Resolves when a new account would be kept across a restart. A hydration that
 * failed is retried once; if the stored accounts still cannot be read this
 * throws, since adding one now would lose it.
 */
export const ensureAccountsWritable = async (): Promise<void> => {
    await whenAccountsHydrationSettled()
    if (!isWriteBlocked) return
    await rehydrateAccountsStore()
    if (isWriteBlocked) throw new AccountsStorageUnavailableError()
}

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useAccountsStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useAccountsStore.getState().resetState(),
})
