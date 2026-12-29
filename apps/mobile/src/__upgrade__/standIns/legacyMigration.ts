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

// The native `LegacyMigration` module over a Pera 6 store held in memory. It
// answers with the raw payload, so the app's own decoding and gates run.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Optional } from '@perawallet/wallet-core-shared'
import type {
    LegacySecretRef,
    LegacyStoreLocation,
} from '@perawallet/wallet-extension-platform'
import type { CapturedLegacyStore } from '../../../../../tools/release-fixtures/snapshot'
import { readBootRequest } from '../bootContract'
import { seedSnapshot } from './seed'

export interface LegacyMigrationStandIn {
    hasLegacyData: () => Promise<boolean>
    getLegacyData: () => Promise<unknown>
    getMigrationPlans: () => Promise<unknown>
    wipeMigratedLegacyData: (
        proved: number,
        secrets: LegacySecretRef[],
        storeLocations: LegacyStoreLocation[],
    ) => Promise<void>
    wipeOrphanedLegacySecrets: () => Promise<boolean>
    getOrphanedLegacySecrets: () => Promise<{ status: 'absent' }>
}

interface BridgedRead {
    status: string
}

interface HeldData {
    accounts: { address: string; secretKey: BridgedRead }[]
    hdWallets: {
        walletId: string
        entropy: BridgedRead
        keys: { address: string; privateKey: BridgedRead }[]
    }[]
}

const isHeld = (read: BridgedRead): boolean => read.status !== 'absent'

const refKey = (ref: LegacySecretRef): string =>
    [
        ref.kind,
        'walletId' in ref ? ref.walletId : '',
        'address' in ref ? ref.address : '',
    ].join(':')

const secretsIn = (data: HeldData): LegacySecretRef[] => [
    ...data.accounts
        .filter(account => isHeld(account.secretKey))
        .map(({ address }) => ({ kind: 'account-key' as const, address })),
    ...data.hdWallets.flatMap(wallet => [
        ...(isHeld(wallet.entropy)
            ? [{ kind: 'hd-wallet' as const, walletId: wallet.walletId }]
            : []),
        ...wallet.keys
            .filter(key => isHeld(key.privateKey))
            .map(({ address }) => ({
                kind: 'hd-address-key' as const,
                walletId: wallet.walletId,
                address,
            })),
    ]),
]

let held: Optional<{ legacy: Optional<CapturedLegacyStore> }>
let standIn: Optional<LegacyMigrationStandIn>

const holding = (): { legacy: Optional<CapturedLegacyStore> } =>
    (held ??= { legacy: seedSnapshot().legacy })

/** What is left of the store, for the boot's state dump. */
export const legacyState = (): Optional<CapturedLegacyStore> => holding().legacy

// Read from the set, not the seed: a later boot of a wiped store still runs as
// an upgrade from Pera 6.
export const isPera6Set = (): boolean =>
    existsSync(join(readBootRequest().setDir, 'legacy'))

const build = (): LegacyMigrationStandIn => ({
    hasLegacyData: async () => legacyState() !== undefined,
    getLegacyData: async () => {
        const legacy = legacyState()
        if (legacy === undefined) throw new Error('there is no Pera 6 store')
        // A fresh copy: the import zeroes what it is handed.
        return structuredClone(legacy.data)
    },
    getMigrationPlans: async () => structuredClone(legacyState()?.plans ?? []),
    // Like the native wiper: one secret outside the proven scope and nothing goes.
    wipeMigratedLegacyData: async (_proved, secrets) => {
        const legacy = legacyState()
        if (legacy === undefined) return
        const proven = new Set(secrets.map(refKey))
        const unproven = secretsIn(legacy.data as HeldData).some(
            ref => !proven.has(refKey(ref)),
        )
        if (unproven) throw new Error('unproven secret')
        holding().legacy = undefined
    },
    wipeOrphanedLegacySecrets: async () => false,
    getOrphanedLegacySecrets: async () => ({ status: 'absent' }),
})

export const legacyMigrationModule = (): LegacyMigrationStandIn =>
    (standIn ??= build())
