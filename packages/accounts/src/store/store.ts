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
    type AccountsState,
    type AccountSortMode,
    type HardwareWalletDetails,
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
    addressKeyOf,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { AccountsStorageUnavailableError } from '../errors'
import { countAccountsMigration } from './preservedRecords'
import { withAccountNames } from '../account-names'
import {
    type ACCOUNTS_STATE_VERSION,
    migrateAccountsState,
    type PersistedAccountsState,
} from './accounts-store.migration'
import {
    bindToHardware,
    chainAddressesOf,
    findAccountById,
    hasHardwareDetails,
    resolveDuplicateAccounts,
    throwIfAddressHeld,
    withAccountOverWatch,
} from './accountListRules'
import { useAccountRemovalTombstoneStore } from './removalTombstones'
import { createAccountQueue } from '../use-cases/accountQueue'
import { createAccountUseCases } from '../use-cases/createAccountUseCases'
import { liveAccountDeps } from '../use-cases/liveAccountDeps'
import { isHardwareWalletAccount, isWatchAccount } from '../utils'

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
            ...createAccountUseCases(
                liveAccountDeps(get),
                createAccountQueue(),
            ),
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
