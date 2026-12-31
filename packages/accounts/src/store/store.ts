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
    type AccountsState,
    type AccountSortMode,
    type ChainAccount,
    type EnableChainOptions,
    type HardwareWalletDetails,
    type HdIndexLimit,
    type LaunchAccountMode,
    type PreservedAccountRecord,
    type StagedAuthorities,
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
} from '@perawallet/wallet-core-chain-contract'
import {
    getChainDescriptor,
    selectChainNetworkId,
    useNetworkStore,
} from '@perawallet/wallet-core-chain-shared'
import { kmsCore, zeroBytes } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { accountsChainAdapters, deriveHdKeyForAccount } from '../chain-adapter'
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
import { withAccountNames } from '../account-names'
import {
    discoverWalletActivity,
    hdPathKey,
    type ProbedHdIndex,
} from '../hd-walk'
import { isKeyClaimed, isKeyClaimedByOthers, trackWalk } from '../key-claims'
import {
    type ACCOUNTS_STATE_VERSION,
    migrateAccountsState,
    type PersistedAccountsState,
} from './accounts-store.migration'
import {
    bindToHardware,
    blockingHolder,
    boundToDevice,
    chainAddressesOf,
    hasHardwareDetails,
    holdsAddressOn,
    resolveDuplicateAccounts,
    throwIfAddressHeld,
    withAccountOverWatch,
} from './accountListRules'
import { recordAuthorities } from './recordAuthority'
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
// Bumping this adds the new version's payload to
// conformance/src/suites/store-migration/fixtures.ts. Declared here for
// pera/store-migration-fixtures; the type ties it to the migration's version.
const STORE_VERSION: typeof ACCOUNTS_STATE_VERSION = 8

type AccountListState = Pick<
    AccountsState,
    | 'accounts'
    | 'connectionRevokedThrough'
    | 'selectedAccountId'
    | 'manualAccountOrder'
    | 'launchAccountMode'
    | 'launchAccountId'
>

/** The list a write leaves, and what the list alone can't say. */
type AccountWrite = {
    accounts: readonly WalletAccount[]
    revokedConnectionAddresses?: readonly string[]
    /** `intoId` took over addresses of the accounts `fromIds` in this write. */
    joined?: { fromIds: readonly string[]; intoId: string }
}

/**
 * The state a write over `state` leaves. Every account write goes
 * through here, so duplicates by chain address are resolved (`duplicateRank`)
 * and every account leaves with a name; callers that must surface a duplicate
 * throw before reaching it. The selection and the launch pin follow
 * `write.joined`.
 */
const withAccountList = (
    state: AccountsState,
    write: AccountWrite,
): AccountListState => {
    const { accounts: list, revokedConnectionAddresses, joined } = write
    const follow = (id: Nullable<string>): Nullable<string> =>
        joined && id !== null && joined.fromIds.includes(id)
            ? joined.intoId
            : id
    const selectedId = follow(state.selectedAccountId)
    const launchId = follow(state.launchAccountId)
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
        !accountIds.has(launchId ?? '')

    return {
        accounts,
        connectionRevokedThrough:
            connectionChanges.length > 0
                ? {
                      ...revokedThrough,
                      ...Object.fromEntries(connectionChanges),
                  }
                : revokedThrough,
        selectedAccountId: accountIds.has(selectedId ?? '')
            ? selectedId
            : (accounts.at(0)?.id ?? null),
        manualAccountOrder: [...keptOrder, ...appended],
        launchAccountMode: isPinGone
            ? LaunchAccountModes.lastUsed
            : state.launchAccountMode,
        launchAccountId: isPinGone ? null : launchId,
    }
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

const moveToHardware = (
    get: StoreApi<AccountsState>['getState'],
    set: StoreApi<AccountsState>['setState'],
    current: WalletAccount,
    details: HardwareWalletDetails,
    chainId: ChainId,
    joinId: Optional<string>,
): boolean => {
    const binding = bindToHardware(
        get().accounts,
        current,
        details,
        chainId,
        joinId,
    )
    if (!binding) return false
    const { joinedId } = binding
    if (joinedId === undefined) {
        set({ accounts: binding.accounts })
        return true
    }
    writeAccounts(set, () => ({
        accounts: binding.accounts,
        joined: { fromIds: [current.id], intoId: joinedId },
    }))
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
    compose: (held: readonly WalletAccount[]) => AccountWrite,
): void => {
    let written: WalletAccount[] = []
    set(state => {
        const next = withAccountList(state, compose(state.accounts))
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
    // Spelled out so `resetState` clears it.
    stagedAuthorities: undefined as Optional<StagedAuthorities>,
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
                writeAccounts(set, () => ({
                    accounts,
                    revokedConnectionAddresses,
                }))
            },
            addAccount: (account: WalletAccount) => {
                writeAccounts(set, held => {
                    throwIfAddressHeld(account, held)
                    return { accounts: [...held, account] }
                })
                return findAccountById(get().accounts, account.id)
            },
            addAccounts: (accounts: readonly WalletAccount[]) => {
                if (accounts.length === 0) return
                writeAccounts(set, held => ({
                    accounts: [...held, ...accounts],
                }))
            },
            writeAccountOverWatch: (account: WalletAccount) => {
                let writtenId = account.id
                writeAccounts(set, held => {
                    const next = withAccountOverWatch(
                        held,
                        account,
                        generateOrderedUniqueId,
                    )
                    writtenId = next.writtenId
                    return {
                        accounts: next.accounts,
                        joined: {
                            fromIds: next.replacedIds,
                            intoId: next.writtenId,
                        },
                    }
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
            addDelegatedWatchAccounts: async (
                sourceAddress: string,
                addresses: string[],
                scope: ChainScope,
            ) => {
                const { chainId } = scope
                const unheld = () =>
                    addresses.filter(
                        address =>
                            !holdsAddressOn(get().accounts, address, chainId),
                    )
                const candidates = unheld()
                if (candidates.length === 0) return 0

                await recordAuthorities({
                    [toScopeKey(scope)]: Object.fromEntries(
                        candidates.map(address => [address, sourceAddress]),
                    ),
                })
                // Filtered again: an account can arrive during the write.
                const watchAccounts = unheld().map(address =>
                    buildAccount({
                        custody: { kind: 'watch' },
                        chainId,
                        chains: { [chainId]: { address } },
                    }),
                )
                get().addAccounts(watchAccounts)
                return watchAccounts.length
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

                if (hasHardwareDetails(current, hardwareDetails)) return false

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
                stagedAuthorities: state.stagedAuthorities,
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
