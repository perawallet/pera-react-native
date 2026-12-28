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
    ChainId,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { authorityOf, chainAccountOf } from './credentials'
import type { MultiSigAccount, WalletAccount } from './models'
import {
    findAccountByAddressOn,
    isMultisigAccount,
    isDelegatedAccount,
} from './utils'
import { DelegationTargetNotFoundError } from './errors'
import { accountsChainAdapters } from './chain-adapter'

/**
 * Every "who signs for this account" question derives from this resolution.
 * An account can span chains, so `chainId` names the chain the question is
 * asked on (the transaction's, or the active network's), and that chain's
 * adapter decides. It is answered on the chain's selected network.
 */
export type SignerResolution =
    | { kind: 'ok'; signer: WalletAccount }
    | { kind: 'accountNotFound' }
    | { kind: 'watch'; account: WalletAccount }
    | {
          kind: 'authMissing'
          account: WalletAccount
          authorityAddress: string
      }
    | { kind: 'authIsWatch'; account: WalletAccount; auth: WalletAccount }
    | {
          kind: 'authNoLocalParticipant'
          account: WalletAccount
          auth: MultiSigAccount
      }
    | { kind: 'noLocalParticipant'; account: MultiSigAccount }

/** `account` need not be present in `accounts`; its auth account must be. */
export const resolveSignerForAccount = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): SignerResolution =>
    accountsChainAdapters
        .get(chainId)
        .resolveSigner(account, accounts, getSelectedScope(chainId))

export const resolveSignerFor = (
    address: string,
    accounts: WalletAccount[],
    chainId: ChainId,
): SignerResolution => {
    const account = findAccountByAddressOn(accounts, chainId, address)
    if (!account) return { kind: 'accountNotFound' }
    return resolveSignerForAccount(account, accounts, chainId)
}

/** The account that will produce signatures for `address`, or null. */
export const getSignerFor = (
    address: string,
    accounts: WalletAccount[],
    chainId: ChainId,
): Nullable<WalletAccount> => {
    const r = resolveSignerFor(address, accounts, chainId)
    return r.kind === 'ok' ? r.signer : null
}

/**
 * Unlike `getSignerFor`, `account` need not be present in `accounts`. False on
 * a chain this build doesn't register, which a stored account can still hold.
 */
export const canSignWith = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): boolean =>
    accountsChainAdapters.has(chainId) &&
    resolveSignerForAccount(account, accounts, chainId).kind === 'ok'

/**
 * The account's address on each listed chain where it has an entry and
 * something held can sign for it, in `chainIds` order.
 */
export const signingAddressesOn = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainIds: readonly ChainId[],
): string[] =>
    chainIds.flatMap(chainId => {
        const address = chainAccountOf(account, chainId)?.address
        return address && canSignWith(account, accounts, chainId)
            ? [address]
            : []
    })

/**
 * The authority account (itself when not delegated) with no signability
 * check; callers classify it themselves (watch, multisig, hardware). Null only
 * when the authority isn't held locally.
 */
export const getAuthAccount = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): Nullable<WalletAccount> =>
    accountsChainAdapters
        .get(chainId)
        .getAuthAccount(account, accounts, getSelectedScope(chainId))

/**
 * Throwing form of {@link getAuthAccount}, for the signing path: throws
 * `DelegationTargetNotFoundError`, which the signing UI maps to a specific message.
 */
export const resolveAuthAccount = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): WalletAccount => {
    const auth = getAuthAccount(account, accounts, chainId)
    if (auth) return auth
    throw new DelegationTargetNotFoundError(
        authorityOf(account, getSelectedScope(chainId)) ?? '',
    )
}

/**
 * The authority account only when `address` is delegated; null when it is not,
 * when it isn't held, or when its authority isn't held.
 */
export const getDelegatedAccount = (
    address: string,
    accounts: WalletAccount[],
    chainId: ChainId,
): Nullable<WalletAccount> => {
    const account = findAccountByAddressOn(accounts, chainId, address)
    if (!account || !isDelegatedAccount(account, chainId)) return null
    return getAuthAccount(account, accounts, chainId)
}

/** The "multisig with no local participant" display state. */
export const isMultisigUnsignable = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): boolean =>
    isMultisigAccount(account) && !canSignWith(account, accounts, chainId)

export type DelegateTransition = {
    /** The delegated account itself, not followed to its authority. */
    from: WalletAccount
    /** The account that now signs for it. */
    to: WalletAccount
}

/** Backs the delegated account's signer label and info-sheet copy. */
export const delegateTransitionFor = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): Nullable<DelegateTransition> => {
    if (!isDelegatedAccount(account, chainId)) return null
    const r = resolveSignerForAccount(account, accounts, chainId)
    return r.kind === 'ok' ? { from: account, to: r.signer } : null
}

/**
 * Whether `source` can hand its authority to the held account at
 * `authorityAddress` right now, under any of the chain's target kinds.
 */
export const canMoveAuthorityTo = (
    authorityAddress: string,
    sourceAddress: string,
    accounts: WalletAccount[],
    scope: ChainScope,
): boolean => {
    const { authority } = accountsChainAdapters.get(scope.chainId)
    const source = findAccountByAddressOn(
        accounts,
        scope.chainId,
        sourceAddress,
    )
    const target = findAccountByAddressOn(
        accounts,
        scope.chainId,
        authorityAddress,
    )
    if (!authority || !source || !target) return false
    return authority.targetKinds.some(({ id }) =>
        authority.isEligibleTarget(id, target, source, accounts, scope),
    )
}

/** Whether something held could sign for `account` if it were its own authority. */
export const canSignForItself = (
    account: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): boolean =>
    accountsChainAdapters
        .get(chainId)
        .authority?.canSignForItself(account, accounts) ?? false

/** False on a chain whose signing authority can't be delegated. */
export const isAuthorityDowngrade = (
    source: WalletAccount,
    target: WalletAccount,
    accounts: WalletAccount[],
    chainId: ChainId,
): boolean =>
    accountsChainAdapters
        .get(chainId)
        .authority?.isAuthorityDowngrade(
            source,
            target,
            accounts,
            getSelectedScope(chainId),
        ) ?? false
