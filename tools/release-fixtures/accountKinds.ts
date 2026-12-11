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

import { ACCOUNT_KINDS } from './drivers/contract.js'
import type { AccountKind } from './drivers/contract.js'
import type { KeystoreRecord } from './keystoreRecords.js'
import type { CapturedSnapshot } from './snapshot.js'

export const ACCOUNTS_STORE_KEY = 'accounts-store'

const PASSKEY_KEY_TYPES = ['hd-derived-p256', 'xhd-derived-p256']

export interface StoredAccountsBlob {
    state: { accounts: Record<string, unknown>[] } & Record<string, unknown>
    version: number
}

/** The `{ state, version }` blob the accounts store persisted, as its raw text parsed. */
export const readAccountsBlob = (
    snapshot: CapturedSnapshot,
): StoredAccountsBlob | undefined => {
    const raw = snapshot.mmkv['mmkv.default']?.[ACCOUNTS_STORE_KEY]
    if (typeof raw !== 'string') return undefined
    const parsed = JSON.parse(raw) as Partial<StoredAccountsBlob>
    if (
        parsed.state === undefined ||
        !Array.isArray(parsed.state.accounts) ||
        typeof parsed.version !== 'number'
    ) {
        throw new Error(
            `${ACCOUNTS_STORE_KEY} is not a { state, version } blob`,
        )
    }
    return parsed as StoredAccountsBlob
}

const kindOfCustody = (custody: unknown): AccountKind | undefined => {
    if (custody === null || typeof custody !== 'object') return undefined
    const { kind, seed } = custody as { kind?: unknown; seed?: unknown }
    if (kind === 'local') {
        if (seed === 'bip39') return 'hd'
        if (seed === null) return 'algo25'
        return undefined
    }
    if (kind === 'watch') return 'watch'
    if (kind === 'hardware') return 'ledger'
    if (kind === 'multisig') return 'joint'
    return undefined
}

/** The account kinds a snapshot holds, in `ACCOUNT_KINDS` order. */
export const accountKindsOf = (
    snapshot: CapturedSnapshot,
    records: readonly KeystoreRecord[],
): AccountKind[] => {
    const found = new Set<AccountKind>()
    for (const account of readAccountsBlob(snapshot)?.state.accounts ?? []) {
        const kind = kindOfCustody(account.custody)
        if (kind !== undefined) found.add(kind)
    }
    if (
        records.some(
            record =>
                record.type !== undefined &&
                PASSKEY_KEY_TYPES.includes(record.type),
        )
    ) {
        found.add('passkey')
    }
    return ACCOUNT_KINDS.filter(kind => found.has(kind))
}
