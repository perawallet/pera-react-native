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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    readQuarantine,
    readSnapshot,
    snapshotKeyFor,
    type Optional,
    type QuarantinableStorage,
} from '@perawallet/wallet-core-shared'
import { ACCOUNTS_STORE_NAME, migrateAccountsState } from '../store'

export type FoundAccountName = {
    name: string
    /** Where the account sat in the user's ordering; lower comes first. */
    position: number
    chainIds: readonly ChainId[]
}

/** Keyed by the signing key an account held, since that is what survives in the keystore. */
export type FoundAccountNames = ReadonlyMap<string, FoundAccountName>

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const namesFromBlob = (raw: string): Optional<FoundAccountNames> => {
    try {
        const parsed: unknown = JSON.parse(raw)
        if (!isObject(parsed) || typeof parsed.version !== 'number') {
            return undefined
        }
        const state: unknown = migrateAccountsState(
            parsed.state,
            parsed.version,
        )
        if (!isObject(state) || !Array.isArray(state.accounts)) {
            return undefined
        }
        const order: unknown[] = Array.isArray(state.manualAccountOrder)
            ? state.manualAccountOrder
            : []
        const names = new Map<string, FoundAccountName>()
        for (const [index, account] of (
            state.accounts as unknown[]
        ).entries()) {
            if (!isObject(account) || !isObject(account.chains)) continue
            const manualPosition = order.indexOf(account.id)
            const found: Omit<FoundAccountName, 'chainIds'> = {
                name: typeof account.name === 'string' ? account.name : '',
                position: manualPosition === -1 ? index : manualPosition,
            }
            const chainIds = Object.keys(account.chains) as ChainId[]
            for (const entry of Object.values(account.chains)) {
                const keyPairId = isObject(entry) ? entry.keyPairId : undefined
                if (typeof keyPairId === 'string') {
                    names.set(keyPairId, { ...found, chainIds })
                }
            }
        }
        return names
    } catch {
        return undefined
    }
}

/**
 * Names, order and chains the user had on the accounts a reset or quarantine
 * took, read from the quarantined blobs (newest first) and then the
 * pre-migration snapshot. Reads only: neither copy is touched, and one that
 * cannot be read or decoded contributes nothing. The first blob to name a key
 * wins.
 */
export const readFoundAccountNames = (
    storage: QuarantinableStorage,
): FoundAccountNames => {
    const blobs: string[] = []
    const quarantine = readQuarantine(storage, ACCOUNTS_STORE_NAME)
    if (quarantine.status === 'read') {
        blobs.push(
            ...[...quarantine.value]
                .sort((a, b) => b.quarantinedAt - a.quarantinedAt)
                .flatMap(entry =>
                    typeof entry?.raw === 'string' ? entry.raw : [],
                ),
        )
    }
    const snapshot = readSnapshot(storage, snapshotKeyFor(ACCOUNTS_STORE_NAME))
    if (snapshot.status === 'read') {
        const raw = snapshot.value.entries[ACCOUNTS_STORE_NAME]
        if (typeof raw === 'string') blobs.push(raw)
    }

    const names = new Map<string, FoundAccountName>()
    for (const blob of blobs) {
        for (const [keyPairId, found] of namesFromBlob(blob) ?? []) {
            if (!names.has(keyPairId)) names.set(keyPairId, found)
        }
    }
    return names
}
