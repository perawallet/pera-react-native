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

import type {
    AccountChains,
    ChainAccount,
    HardwareWalletAccount,
    HardwareWalletDetails,
    WalletAccount,
} from '../models'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    CHAIN_IDS,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { accountsChainAdapters } from '../chain-adapter'
import {
    buildAccount,
    chainAccountOf,
    findAddressHolder,
    hardwareJoinCandidates,
} from '../credentials'
import { AccountNotFoundError, DuplicateAccountError } from '../errors'
import { isUnnamed } from '../account-names'
import { isSameAddress, isWatchAccount } from '../utils'

type ChainAddress = { chainId: ChainId; address: string }

export const chainAddressesOf = (account: WalletAccount): ChainAddress[] =>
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

export const throwIfAddressHeld = (
    account: WalletAccount,
    accounts: readonly WalletAccount[],
): void => {
    const candidate = chainAddressesOf(account)
    for (const existing of accounts) {
        const shared = sharedChainAddress(candidate, chainAddressesOf(existing))
        if (shared !== undefined) {
            throw new DuplicateAccountError(shared.address, existing)
        }
    }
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
 * intentional operation (`upgradeWatchAccountToHardware`); doing it
 * implicitly here would be far too subtle to reason about at a call site that
 * just wanted to write a list of accounts.
 */
export const resolveDuplicateAccounts = (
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

export const holdsAddressOn = (
    accounts: readonly WalletAccount[],
    address: string,
    chainId: ChainId,
): boolean =>
    accounts.some(account => {
        const held = chainAccountOf(account, chainId)?.address
        return held !== undefined && isSameAddress(chainId, held, address)
    })

/**
 * `accounts` with `account` written over each watch account that holds one of
 * its addresses. A new account takes the first one's place and id, and its name
 * when it has none, so a selection, order or launch pin naming the watch
 * account still points at the address. Chains `account` isn't on stay watched.
 */
const withWatchReplaced = (
    accounts: readonly WalletAccount[],
    account: WalletAccount,
    createId: () => string,
): {
    accounts: WalletAccount[]
    written: WalletAccount
    replacedIds: string[]
} => {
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
        const id = held === place ? createId() : held.id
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
        replacedIds: accounts
            .filter(held => held !== place && isReplaced(held))
            .map(({ id }) => id),
    }
}

/**
 * The list with `account` written over the watch accounts holding its
 * addresses, and the id it ended up under. `replacedIds` are the other watch
 * accounts it took an address from, including those still watching other chains.
 */
export const withAccountOverWatch = (
    accounts: readonly WalletAccount[],
    account: WalletAccount,
    createId: () => string,
): {
    accounts: WalletAccount[]
    writtenId: string
    replacedIds: string[]
} => {
    const {
        accounts: replaced,
        written,
        replacedIds,
    } = withWatchReplaced(accounts, account, createId)
    const resolved = resolveDuplicateAccounts(replaced)
    // Another account can take the address while the caller
    // builds this one, and dedupe would then drop it silently.
    if (!resolved.includes(written)) {
        throwIfAddressHeld(written, resolved)
    }
    return { accounts: resolved, writtenId: written.id, replacedIds }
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

export const findAccountById = (
    accounts: readonly WalletAccount[],
    accountId: string,
): WalletAccount => {
    const account = accounts.find(a => a.id === accountId)
    if (!account) throw new AccountNotFoundError(accountId)
    return account
}

export const withChainEntry = (
    accounts: readonly WalletAccount[],
    accountId: string,
    additions: AccountChains,
): WalletAccount[] =>
    accounts.map(account =>
        account.id === accountId
            ? { ...account, chains: { ...account.chains, ...additions } }
            : account,
    )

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
export const boundToDevice = (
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

type HardwareBinding = {
    accounts: WalletAccount[]
    /** The account that took over `current`'s entries; `undefined` when `current` was rebound in place. */
    joinedId: Optional<string>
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
export const bindToHardware = (
    accounts: readonly WalletAccount[],
    current: WalletAccount,
    details: HardwareWalletDetails,
    chainId: ChainId,
    joinId: Optional<string>,
): Optional<HardwareBinding> => {
    if (!chainAccountOf(current, chainId)) return undefined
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
        return {
            accounts: accounts.flatMap(account =>
                account.id === current.id
                    ? []
                    : [account.id === holder.id ? merged : account],
            ),
            joinedId: holder.id,
        }
    }
    const rebound = rebindToHardware(current, details, chainId)
    if (!rebound) return undefined
    return {
        accounts: accounts.map(account =>
            account.id === current.id ? rebound : account,
        ),
        joinedId: undefined,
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

/** Whether the account is already bound to exactly this device and index. */
export const hasHardwareDetails = (
    account: HardwareWalletAccount,
    details: HardwareWalletDetails,
): boolean => {
    const { accountIndex, ...device } = details
    return (
        account.custody.accountIndex === accountIndex &&
        sameDevice(account.custody.device, device)
    )
}
