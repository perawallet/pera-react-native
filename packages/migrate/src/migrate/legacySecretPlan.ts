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
    chainAccountOf,
    isNamedByPreservedRecord,
    isWatchAccount,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import {
    isFailed,
    isRead,
    type Nullable,
    type Optional,
    type ReadResult,
    type SecretProof,
} from '@perawallet/wallet-core-shared'
import type {
    LegacyMigrationData,
    LegacySecretInventory,
    LegacySecretRef,
} from '@perawallet/wallet-extension-platform'
import { migrationChainAdapters } from '../chain-adapter'
import { useMigrationGateStore } from '../store'
import { holdsLegacyAccountKey } from './legacyAccountKey'

export type LegacySecretBlockReason =
    | 'keys-unread'
    | 'import-not-proven'
    | 'keys-held-as-watch'
    | 'keys-missing-from-keystore'
    | 'keyed-account-removed'

// Earlier wins when one wipe is blocked for several reasons.
const BLOCK_REASON_ORDER: readonly LegacySecretBlockReason[] = [
    'keys-unread',
    'import-not-proven',
    'keys-held-as-watch',
    'keys-missing-from-keystore',
    'keyed-account-removed',
]

export type LegacySecretPlan =
    | {
          status: 'blocked'
          reason: LegacySecretBlockReason
          addresses: string[]
      }
    | {
          status: 'ready'
          proofs: SecretProof[]
          refs: LegacySecretRef[]
          /** Refs with no proof: secrets of keys the user removed in Pera 7. */
          discarded: number
      }

export const migratedAccountsByAddress = (
    chainId: ChainId,
): Map<string, WalletAccount> => {
    const byAddress = new Map<string, WalletAccount>()
    for (const account of useAccountsStore.getState().accounts) {
        const address = chainAccountOf(account, chainId)?.address
        if (address) byAddress.set(address, account)
    }
    return byAddress
}

/** Accounts whose secret was read are the ones the import must have carried over with a key. */
const PROVEN_IMPORT_RESULTS: ReadonlySet<string> = new Set([
    'carried-over-with-key',
    'skipped-existing-verified',
])

export const isDiscarded = (
    address: string,
    migrated: Optional<WalletAccount>,
): boolean =>
    (!migrated || isWatchAccount(migrated)) &&
    useMigrationGateStore.getState().removedKeyAddresses.includes(address) &&
    // A record the store could not decode may still be this address's account.
    !isNamedByPreservedRecord(
        address,
        useAccountsStore.getState().preservedRecords,
    )

/**
 * Why the Pera 6 secrets of `address` may not be deleted, or `null` when the keystore
 * holds them or the user discarded them.
 */
export const accountBlockReason = (
    address: string,
    migrated: Optional<WalletAccount>,
    chainId: ChainId,
): Nullable<LegacySecretBlockReason> => {
    if (isDiscarded(address, migrated)) return null
    const result = useMigrationGateStore.getState().legacyImportResults[address]
    if (!migrated) {
        return result === undefined
            ? 'import-not-proven'
            : 'keyed-account-removed'
    }
    if (isWatchAccount(migrated)) return 'keys-held-as-watch'
    if (
        !holdsLegacyAccountKey(
            chainAccountOf(migrated, chainId)?.keyPairId,
            migrated.custody.kind === 'local' &&
                migrated.custody.seed === 'bip39',
        )
    ) {
        return 'keys-missing-from-keystore'
    }
    return result !== undefined && PROVEN_IMPORT_RESULTS.has(result)
        ? null
        : 'import-not-proven'
}

/** The secrets the wipe would delete; accounts with no secret read are left out. */
export const legacySecretInventoryOf = (
    data: LegacyMigrationData,
): LegacySecretInventory => ({
    accountKeys: data.accounts.filter(
        account => account.secretKey.status !== 'absent',
    ),
    hdWallets: data.hdSeeds,
})

const isUnreadKey = (read: ReadResult<Uint8Array>): boolean =>
    isFailed(read) || (isRead(read) && read.value.length === 0)

const hasUnreadKey = (inventory: LegacySecretInventory): boolean =>
    inventory.accountKeys.some(account => isUnreadKey(account.secretKey)) ||
    inventory.hdWallets.some(
        wallet =>
            isUnreadKey(wallet.entropy) ||
            wallet.keys.some(key => isUnreadKey(key.privateKey)) ||
            // Address keys under an entropy that is not there have no seed to be proven against.
            (wallet.entropy.status === 'absent' &&
                wallet.keys.some(key => key.privateKey.status === 'read')),
    )

type OwnerChecks = {
    reasons: LegacySecretBlockReason[]
    addresses: string[]
    /** Signing key of the first owner whose key the keystore holds. */
    signingKeyId: Optional<string>
}

const checkOwners = (
    addresses: readonly string[],
    chainId: ChainId,
    byAddress: Map<string, WalletAccount>,
): OwnerChecks => {
    const checks: OwnerChecks = {
        reasons: [],
        addresses: [],
        signingKeyId: undefined,
    }
    for (const address of new Set(addresses)) {
        const migrated = byAddress.get(address)
        const reason = accountBlockReason(address, migrated, chainId)
        if (reason !== null) {
            checks.reasons.push(reason)
            checks.addresses.push(address)
        }
        if (reason === null && migrated && !isDiscarded(address, migrated)) {
            checks.signingKeyId ??= chainAccountOf(migrated, chainId)?.keyPairId
        }
    }
    return checks
}

const blockedPlan = (
    reasons: readonly LegacySecretBlockReason[],
    addresses: readonly string[],
): LegacySecretPlan => ({
    status: 'blocked',
    reason:
        BLOCK_REASON_ORDER.find(reason => reasons.includes(reason)) ??
        'import-not-proven',
    addresses: [...new Set(addresses)],
})

/**
 * Walks every secret in `inventory` and returns one proof per secret the keystore holds
 * a replacement for, or why none may be deleted. An unreadable key blocks everything: it
 * may be the only copy.
 */
export const planLegacySecretDeletion = (
    inventory: LegacySecretInventory,
    chainId: ChainId,
): LegacySecretPlan => {
    if (hasUnreadKey(inventory)) return blockedPlan(['keys-unread'], [])

    const adapter = migrationChainAdapters.get(chainId)
    const byAddress = migratedAccountsByAddress(chainId)
    const proofs: SecretProof[] = []
    const refs: LegacySecretRef[] = []
    const blockReasons: LegacySecretBlockReason[] = []
    const blockedAddresses: string[] = []
    let discarded = 0

    const block = (checks: OwnerChecks): void => {
        blockReasons.push(...checks.reasons)
        blockedAddresses.push(...checks.addresses)
    }

    for (const account of inventory.accountKeys) {
        if (!isRead(account.secretKey)) continue
        const checks = checkOwners([account.address], chainId, byAddress)
        if (checks.reasons.length > 0) {
            block(checks)
            continue
        }
        refs.push({ kind: 'account-key', address: account.address })
        if (checks.signingKeyId === undefined) {
            discarded += 1
            continue
        }
        proofs.push(
            adapter.legacySecretProof(
                { kind: 'account-key', bytes: account.secretKey.value },
                checks.signingKeyId,
            ),
        )
    }

    for (const wallet of inventory.hdWallets) {
        const keysRead = wallet.keys.filter(key => isRead(key.privateKey))
        if (!isRead(wallet.entropy) && keysRead.length === 0) continue
        const checks = checkOwners(
            wallet.keys.map(key => key.address),
            chainId,
            byAddress,
        )
        // Entropy that no account carries over is held by nothing else.
        if (wallet.keys.length === 0) checks.reasons.push('import-not-proven')
        if (checks.reasons.length > 0) {
            block(checks)
            continue
        }
        const walletRefs: LegacySecretRef[] = [
            ...(isRead(wallet.entropy)
                ? [{ kind: 'hd-wallet' as const, walletId: wallet.walletId }]
                : []),
            ...keysRead.map(key => ({
                kind: 'hd-address-key' as const,
                walletId: wallet.walletId,
                address: key.address,
            })),
        ]
        refs.push(...walletRefs)
        if (checks.signingKeyId === undefined || !isRead(wallet.entropy)) {
            discarded += walletRefs.length
            continue
        }
        proofs.push(
            adapter.legacySecretProof(
                { kind: 'hd-wallet', bytes: wallet.entropy.value },
                checks.signingKeyId,
            ),
        )
    }

    return blockReasons.length > 0
        ? blockedPlan(blockReasons, blockedAddresses)
        : { status: 'ready', proofs, refs, discarded }
}

/** Zeroes every secret read into `inventory`. */
export const scrubLegacySecretInventory = (
    inventory: LegacySecretInventory,
): void => {
    const zeroRead = (read: ReadResult<Uint8Array>): void => {
        if (isRead(read)) zeroBytes(read.value)
    }
    for (const account of inventory.accountKeys) zeroRead(account.secretKey)
    for (const wallet of inventory.hdWallets) {
        zeroRead(wallet.entropy)
        for (const key of wallet.keys) zeroRead(key.privateKey)
    }
}
