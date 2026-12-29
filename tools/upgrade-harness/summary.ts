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

import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    PASSKEY_KEY_TYPES,
    accountsOf,
    readAccountsBlob,
} from '../release-fixtures/accountKinds.js'
import type { CapturedAccount } from '../release-fixtures/accountKinds.js'
import type { AccountKind } from '../release-fixtures/drivers/contract.js'
import {
    SealedRecordError,
    readSnapshotRecords,
} from '../release-fixtures/keystoreRecords.js'
import type { KeystoreRecord } from '../release-fixtures/keystoreRecords.js'
import type { CapturedSnapshot } from '../release-fixtures/snapshot.js'
import { summarizeLegacyStore } from './legacyStore.js'

export interface HeldAccount {
    address: string
    kind: AccountKind
    keyPairId: Nullable<string>
    /** Whether the stored bytes hold what signing needs: key material, or enough joint members that do. */
    canSign: boolean
}

export interface UpgradeSummary {
    accounts: HeldAccount[]
    /** Keystore record ids of the passkeys. */
    passkeyIds: string[]
    /** Keystore record ids that hold secret material. */
    secretIds: string[]
    /** The account kind each secret belongs to, keyed by secret id. A secret no account owns has none. */
    secretKinds: Record<string, AccountKind>
}

const holdsMaterial = (record: KeystoreRecord | undefined): boolean =>
    record?.secret !== undefined && record.secret.length > 0

const isPasskey = (record: KeystoreRecord): boolean =>
    record.type !== undefined && PASSKEY_KEY_TYPES.includes(record.type)

const topAncestorOf = (
    id: string,
    byId: ReadonlyMap<string, KeystoreRecord>,
): string => {
    const seen = new Set<string>()
    let current = id
    while (!seen.has(current)) {
        seen.add(current)
        const parent = byId.get(current)?.metadata.parentKeyId
        if (typeof parent !== 'string') break
        current = parent
    }
    return current
}

// An account owns every key in the tree its own key belongs to: the seed or
// entropy above it, and whatever else was derived from them.
const kindsOf = (
    records: readonly KeystoreRecord[],
    byId: ReadonlyMap<string, KeystoreRecord>,
    accounts: readonly CapturedAccount[],
): Record<string, AccountKind> => {
    const kindByAncestor = new Map<string, AccountKind>()
    for (const account of accounts) {
        if (account.keyPairId === null) continue
        kindByAncestor.set(topAncestorOf(account.keyPairId, byId), account.kind)
    }
    const kinds: Record<string, AccountKind> = {}
    for (const record of records) {
        const kind = isPasskey(record)
            ? 'passkey'
            : kindByAncestor.get(topAncestorOf(record.id, byId))
        if (kind !== undefined) kinds[record.id] = kind
    }
    return kinds
}

/**
 * The account kind each keystore record belongs to, keyed by record id. Wider
 * than `secretKinds`, since a derived key holds no material and is still an
 * account's. Empty for a keystore nothing opens.
 */
export const recordKindsOf = (
    snapshot: CapturedSnapshot,
): Record<string, AccountKind> => {
    let records: KeystoreRecord[]
    try {
        records = readSnapshotRecords(snapshot)
    } catch (error) {
        if (error instanceof SealedRecordError) return {}
        throw error
    }
    const byId = new Map(records.map(record => [record.id, record]))
    return kindsOf(records, byId, accountsOf(snapshot))
}

interface MultisigShape {
    threshold: number
    addresses: string[]
}

const multisigOf = (
    snapshot: CapturedSnapshot,
    address: string,
): Nullable<MultisigShape> => {
    for (const account of readAccountsBlob(snapshot)?.state.accounts ?? []) {
        const algorand = (
            account.chains as Record<string, Record<string, unknown>>
        )?.algorand
        if (algorand?.address !== address) continue
        const multisig = (
            algorand.native as Record<string, unknown> | undefined
        )?.multisig as Partial<MultisigShape> | undefined
        if (
            typeof multisig?.threshold === 'number' &&
            Array.isArray(multisig.addresses)
        ) {
            return {
                threshold: multisig.threshold,
                addresses: multisig.addresses,
            }
        }
    }
    return null
}

const summarizeStores = (snapshot: CapturedSnapshot): UpgradeSummary => {
    const records = readSnapshotRecords(snapshot)
    const byId = new Map(records.map(record => [record.id, record]))
    const roots = records.filter(
        record => record.type === 'hd-root-key' && holdsMaterial(record),
    )

    const canSignLocally = (
        kind: AccountKind,
        keyPairId: Nullable<string>,
    ): boolean => {
        if (keyPairId === null) return false
        const record = byId.get(keyPairId)
        if (record === undefined) return false
        if (kind === 'algo25') return holdsMaterial(record)
        if (kind !== 'hd') return false
        // A derived key keeps no material of its own; it signs through its root.
        return (
            holdsMaterial(record) ||
            roots.some(root => keyPairId.startsWith(`${root.id}-`))
        )
    }

    const captured = accountsOf(snapshot)
    const signableByAddress = new Set(
        captured
            .filter(account => canSignLocally(account.kind, account.keyPairId))
            .map(account => account.address),
    )

    const accounts: HeldAccount[] = captured.map(account => {
        let canSign = signableByAddress.has(account.address)
        if (account.kind === 'joint') {
            const multisig = multisigOf(snapshot, account.address)
            canSign =
                multisig !== null &&
                multisig.addresses.filter(address =>
                    signableByAddress.has(address),
                ).length >= multisig.threshold
        }
        return {
            address: account.address,
            kind: account.kind,
            keyPairId: account.keyPairId,
            canSign,
        }
    })

    const secrets = records.filter(holdsMaterial)
    return {
        accounts,
        passkeyIds: records.filter(isPasskey).map(record => record.id),
        secretIds: secrets.map(record => record.id),
        secretKinds: kindsOf(secrets, byId, captured),
    }
}

// A device part-way through a Pera 6 upgrade holds accounts in both places.
export const summarizeSnapshot = (
    snapshot: CapturedSnapshot,
): UpgradeSummary => {
    const stored = summarizeStores(snapshot)
    if (snapshot.legacy === undefined) return stored
    const legacy = summarizeLegacyStore(snapshot.legacy)
    const storedAddresses = new Set(
        stored.accounts.map(account => account.address),
    )
    return {
        accounts: [
            ...stored.accounts,
            ...legacy.accounts.filter(
                account => !storedAddresses.has(account.address),
            ),
        ],
        passkeyIds: [...new Set([...stored.passkeyIds, ...legacy.passkeyIds])],
        secretIds: [...stored.secretIds, ...legacy.secretIds],
        secretKinds: { ...stored.secretKinds, ...legacy.secretKinds },
    }
}
