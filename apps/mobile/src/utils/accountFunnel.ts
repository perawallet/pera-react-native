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
    failureReasonOf,
    keepLateResult,
    takeLateResult,
    track,
    watchConsent,
    type EventProperties,
    type EventValue,
    type FailureReason,
} from '@perawallet/wallet-core-device'
import {
    AddressMismatchError,
    DuplicateAccountError,
    getAllAccounts,
    isMultisigAccount,
    isWatchAccount,
    localKeyKindOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { CloudBackupRestoreError } from '@perawallet/wallet-core-backup'
import { InvalidMnemonicError } from '@perawallet/wallet-core-kms'
import {
    isPostQuantumScheme,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'

export type AccountMethod = EventValue<'account_add', 'method'>

const FUNDED_ID = 'wallet_funded'

// None of these brings a key, so a balance on them is not a funded wallet.
const KEYLESS_METHODS: ReadonlySet<AccountMethod> = new Set([
    'watch',
    'import_rekeyed',
    'create_shared',
    'import_shared',
])

const isKeyless = (account: WalletAccount): boolean =>
    isWatchAccount(account) || isMultisigAccount(account)

export const createMethodOf = (
    { custody }: WalletAccount,
    chainId: ChainId,
): AccountMethod => {
    const scheme =
        custody.kind === 'local'
            ? localKeyKindOf(chainId, custody.seed)?.signingScheme
            : undefined
    return scheme && isPostQuantumScheme(scheme) ? 'create_quantum' : 'create'
}

const reasonOf = (error: unknown): FailureReason => {
    if (error instanceof DuplicateAccountError) return 'duplicate'
    if (
        error instanceof AddressMismatchError ||
        error instanceof InvalidMnemonicError
    ) {
        return 'invalid'
    }
    if (error instanceof CloudBackupRestoreError) {
        return error.category === 'UNKNOWN'
            ? failureReasonOf(error.cause)
            : 'invalid'
    }
    return failureReasonOf(error)
}

// A restore or import can outlive the consent it started with.
const consentSinceStart = new Map<AccountMethod, () => boolean>()

const hasConsentHeld = (method: AccountMethod): boolean =>
    consentSinceStart.get(method)?.() ?? true

/** Reports how accounts are added, and when a new wallet first holds funds. */
export const accountFunnel = {
    /** A way to add an account was chosen. */
    started: (method: AccountMethod): void => {
        consentSinceStart.set(method, watchConsent())
        track('onboarding_start', { method })
    },
    failed: (
        method: AccountMethod,
        error: unknown,
        reason: FailureReason = reasonOf(error),
    ): void => {
        if (hasConsentHeld(method)) track('onboarding_fail', { method, reason })
    },
    /**
     * Accounts were saved. `before` is the list from just before the save: with
     * nothing new in it since, as when an import only met accounts already
     * held, nothing is reported.
     */
    added: (
        method: AccountMethod,
        chainId: ChainId,
        before: readonly WalletAccount[],
    ): void => {
        const heldBefore = new Map(before.map(held => [held.id, held]))
        // By id: a hardware import can also turn a watch account into a signing
        // one, or merge two accounts, without making the list longer.
        const hasNew = getAllAccounts().some(account => {
            const held = heldBefore.get(account.id)
            return !held || (isWatchAccount(held) && !isWatchAccount(account))
        })
        if (!hasNew || !hasConsentHeld(method)) return
        track('account_add', {
            method,
            chain_id: chainId,
            is_first: before.length === 0,
        })
        if (!KEYLESS_METHODS.has(method) && before.every(isKeyless)) {
            keepLateResult(FUNDED_ID, { method })
        }
    },
    /** A signing account shows a balance; only a wallet new since this shipped reports it, once. */
    balanceSeen: (chainId: ChainId): void => {
        const kept = takeLateResult(FUNDED_ID)
        if (!kept) return
        track('wallet_funded', {
            ...(kept.properties as Pick<
                EventProperties<'wallet_funded'>,
                'method'
            >),
            chain_id: chainId,
        })
    },
}
