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
    LaunchAccountModes,
    type AccountChains,
    type AccountCustody,
    type AccountsState,
    type PreservedAccountRecord,
    type RecordedAuthorities,
    type WalletAccount,
} from '../models'
import type { Maybe, Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    addressCodecs,
    CHAIN_IDS,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    accountsChainAdapters,
    type DecodedAccountRecord,
    type DecodedLegacyRecord,
} from '../chain-adapter'
import { hdIndexOf, withEnablement } from '../credentials'
import {
    DEFAULT_ACCOUNT_NAME_TEMPLATES,
    isUnnamed,
    withAccountNames,
} from '../account-names'
import { isHardwareWalletAccount } from '../utils'
import {
    stageAuthorities,
    type AuthorityMaps,
} from './accounts-store.v8.migration'

// Changing `migrateAccountsState` adds the payload the outgoing version wrote
// to conformance/src/suites/store-migration/fixtures.ts.
/** The version `migrateAccountsState` brings a payload to. */
export const ACCOUNTS_STATE_VERSION = 8

/** What the store writes. */
export type PersistedAccountsState = Pick<
    AccountsState,
    | 'accounts'
    | 'selectedAccountId'
    | 'sortMode'
    | 'manualAccountOrder'
    | 'launchAccountMode'
    | 'launchAccountId'
> &
    Partial<
        Pick<
            AccountsState,
            | 'connectionRevokedThrough'
            | 'preservedRecords'
            | 'stagedAuthorities'
        >
    >

/** A v5-v7 payload, or an older one once its records are decoded. */
type PreV8AccountsState = PersistedAccountsState & AuthorityMaps

type PersistedRecord = Record<string, unknown> & {
    id?: unknown
    address?: string
}

type PersistedEntry = Maybe<PersistedRecord>

/** State as v0-v4 persisted it: records carried the legacy fields, and selection was keyed by address. */
type LegacyPersistedState = Partial<Omit<PersistedAccountsState, 'accounts'>> &
    AuthorityMaps & {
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

type LiftedAuthorities = Required<AuthorityMaps>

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

// Before v5 every record decodes through the registered chain adapters, so
// this runs only after they register (`rehydrateAccountsStore`).
const migrateToV5 = (
    persistedState: unknown,
    version: number,
): PreV8AccountsState => {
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
 * Each record keeps only its custody and chain entries. A record no chain decodes
 * intact, or that decodes only as a downgrade, is kept as persisted in
 * `preservedRecords` rather than dropped. Selection moves from addresses to account ids. Every
 * entry persisted before v6 is recorded as enabled at creation, and every
 * account persisted before v7 without a name gets the one it showed. The
 * authorities persisted or carried by records before v8 are staged for the database.
 */
export const migrateAccountsState = (
    persistedState: unknown,
    version: number,
): PersistedAccountsState => {
    if (version >= ACCOUNTS_STATE_VERSION) {
        return persistedState as PersistedAccountsState
    }
    const state =
        version >= 5
            ? (persistedState as PreV8AccountsState)
            : migrateToV5(persistedState, version)
    const held = state.accounts ?? []
    const stamped = version >= 6 ? held : held.map(stampPreRecordEntries)
    return stageAuthorities({
        ...state,
        accounts: version >= 7 ? held : nameUnnamedAccounts(stamped),
    })
}
