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

import type { Optional } from '@perawallet/wallet-core-shared'
import {
    addressOn,
    AuthorityTargetCategories,
    canSignDirectly,
    hasSigningKeys,
    isHardwareWalletAccount,
    isMultisigAccount,
    type AccountAuthorityOps,
    type AccountsChainAdapter,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { fixtureAuthorityAt } from '../authorities'
import { fixtureScope } from '../chain'
import { requestFixtureNode, type FixtureNodeDelegates } from '../node-client'

const authorityOf = (
    account: WalletAccount,
    scope: ChainScope,
): Optional<string> => {
    const address = addressOn(account, scope)
    return address === undefined
        ? undefined
        : fixtureAuthorityAt(scope, address)
}

const accountAt = (
    accounts: WalletAccount[],
    address: string,
    scope: ChainScope,
): Optional<WalletAccount> =>
    accounts.find(account => addressOn(account, scope) === address)

export const getFixtureAuthAccount: AccountsChainAdapter['getAuthAccount'] = (
    account,
    accounts,
    scope,
) => {
    const authority = authorityOf(account, scope)
    if (authority === undefined) return account
    return accountAt(accounts, authority, scope) ?? null
}

export const resolveFixtureSigner: AccountsChainAdapter['resolveSigner'] = (
    account,
    accounts,
    scope,
) => {
    const authority = authorityOf(account, scope)
    if (authority === undefined) {
        return canSignDirectly(account)
            ? { kind: 'ok', signer: account }
            : { kind: 'watch', account }
    }
    const auth = accountAt(accounts, authority, scope)
    if (!auth) {
        return { kind: 'authMissing', account, authorityAddress: authority }
    }
    return canSignDirectly(auth)
        ? { kind: 'ok', signer: auth }
        : { kind: 'authIsWatch', account, auth }
}

const targetsOfKind: Readonly<
    Record<string, (target: WalletAccount) => boolean>
> = {
    'fx-standard': target =>
        target.custody.kind === 'local' && hasSigningKeys(target),
    'fx-post-quantum': target =>
        // lanekeep-ignore-next-line pera/no-algorand-account-vocabulary reason: the persisted custody seed of a post-quantum key
        target.custody.kind === 'local' && target.custody.seed === 'quantum',
    'fx-hardware': isHardwareWalletAccount,
    'fx-shared': isMultisigAccount,
}

export const fixtureAuthority: AccountAuthorityOps = {
    capability: 'rekey',
    fetchDelegatedAddresses: async authorityAddress => {
        const { addresses } = await requestFixtureNode<FixtureNodeDelegates>(
            `/accounts/${authorityAddress}/delegates`,
        )
        return addresses
    },
    targetKinds: [
        { id: 'fx-standard', category: AuthorityTargetCategories.standard },
        {
            id: 'fx-post-quantum',
            category: AuthorityTargetCategories.postQuantum,
        },
        { id: 'fx-hardware', category: AuthorityTargetCategories.hardware },
        { id: 'fx-shared', category: AuthorityTargetCategories.shared },
    ],
    isDelegated: (account, scope) => authorityOf(account, scope) !== undefined,
    accountsDelegatedTo: (address, accounts) =>
        accounts.filter(account =>
            [fixtureScope('mainnet'), fixtureScope('testnet')].some(
                scope =>
                    addressOn(account, scope) !== address &&
                    authorityOf(account, scope) === address,
            ),
        ),
    isEligibleTarget: (kindId, target, source, _accounts, scope) => {
        const address = addressOn(target, scope)
        return (
            address !== addressOn(source, scope) &&
            address !== authorityOf(source, scope) &&
            authorityOf(target, scope) === undefined &&
            (targetsOfKind[kindId]?.(target) ?? false)
        )
    },
    canSignForItself: account => canSignDirectly(account),
    canSignProgram: (account, scope) =>
        authorityOf(account, scope) === undefined && hasSigningKeys(account),
    isAuthorityDowngrade: (source, target) =>
        isHardwareWalletAccount(source) && !isHardwareWalletAccount(target),
}
