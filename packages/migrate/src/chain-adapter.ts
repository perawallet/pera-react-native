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
    createChainAdapterRegistry,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import type {
    LegacyAccount,
    LegacyPreferences,
} from '@perawallet/wallet-extension-platform'
import type { Nullable, SecretProof } from '@perawallet/wallet-core-shared'
import type {
    LegacySecretCopy,
    MigrateAccountArgs,
    MigratedAccount,
} from './migrate/types'

/** The per-account steps of a Pera 6 migration; registered by the chain package. */
export interface MigrationChainAdapter {
    chainId: ChainId
    migrateAccount(args: MigrateAccountArgs): Promise<MigratedAccount>
    /**
     * True when Pera 6 held no key for the account. Keyless accounts import
     * after key-bearing ones, so a delegation target exists first.
     */
    isKeylessAccount(account: LegacyAccount): boolean
    /** Short label for the failure reason and log. */
    classifyAccountRoute(account: LegacyAccount): string
    /** Records the legacy auth address on the account's selected scope. */
    recordLegacyAuthority(account: LegacyAccount): Promise<void>
    /**
     * The proof that the keystore's replacement for a Pera 6 secret derives the same bytes.
     * `signingKeyId` is the signing key of an account the import carried over with that
     * secret; the replacement unseals the seed behind it.
     */
    legacySecretProof(copy: LegacySecretCopy, signingKeyId: string): SecretProof
    /**
     * The chain's own Pera 6 flags, keyed by the name each persists under after
     * `legacy.`; a `null` flag is not written.
     */
    legacyPreferenceFlags(
        preferences: LegacyPreferences,
    ): Readonly<Record<string, Nullable<boolean>>>
}

export const migrationChainAdapters =
    createChainAdapterRegistry<MigrationChainAdapter>('migration')
