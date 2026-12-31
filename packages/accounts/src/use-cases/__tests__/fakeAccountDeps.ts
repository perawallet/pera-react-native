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

import type { ChainId, NetworkId } from '@perawallet/wallet-core-chain-contract'
import { generateOrderedUniqueId } from '@perawallet/wallet-core-shared'
import {
    ALGORAND_ADDRESS,
    EVM_CHAINS,
    EVM_KEY_ADDRESS,
    EVM_KEY_ID,
    familyHdAddress,
    familyHdKeyId,
    familyHdPublicKey,
} from '../../__tests__/chainFamilies'
import type { WalletAccount } from '../../models'
import {
    findAccountById,
    throwIfAddressHeld,
    withAccountOverWatch,
} from '../../store/accountListRules'
import type {
    AccountsStorePort,
    AccountUseCaseDeps,
    AccountUseCases,
} from '../types'

type AttachedActions = Pick<AccountUseCases, 'enableChain' | 'addChainAccount'>

export type FakeAccountDeps = AccountUseCaseDeps & {
    removedKeys: string[]
    attach(actions: AttachedActions): void
}

const familyOf = (chainId: ChainId) =>
    EVM_CHAINS.includes(chainId) ? 'evm' : 'algorand'

const notAttached = () =>
    Promise.reject(new Error('No store action attached to the fake'))

export const createFakeAccountDeps = ({
    accounts: initialAccounts = [],
    ...overrides
}: Partial<Omit<AccountUseCaseDeps, 'store'>> & {
    accounts?: WalletAccount[]
} = {}): FakeAccountDeps => {
    let accounts = initialAccounts
    let attached: AttachedActions = {
        enableChain: notAttached,
        addChainAccount: notAttached,
    }
    const removedKeys: string[] = []

    // A new object per call, as zustand's `get()` is after a write.
    const store = (): AccountsStorePort => ({
        accounts,
        setAccounts: next => {
            accounts = next
        },
        addAccount: account => {
            throwIfAddressHeld(account, accounts)
            accounts = [...accounts, account]
            return account
        },
        addAccounts: added => {
            accounts = [...accounts, ...added]
        },
        writeAccountOverWatch: account => {
            const next = withAccountOverWatch(
                accounts,
                account,
                generateOrderedUniqueId,
            )
            accounts = next.accounts
            return findAccountById(accounts, next.writtenId)
        },
        enableChain: (...args) => attached.enableChain(...args),
        addChainAccount: (...args) => attached.addChainAccount(...args),
    })

    return {
        store,
        keys: {
            importRawKey: async chainId =>
                familyOf(chainId) === 'evm'
                    ? { keyPairId: EVM_KEY_ID, address: EVM_KEY_ADDRESS }
                    : {
                          keyPairId: 'raw-algorand-key',
                          address: ALGORAND_ADDRESS,
                      },
            deriveHdKey: async (chainId, seedKeyId, { account, keyIndex }) => {
                const family = familyOf(chainId)
                return {
                    keyPairId: familyHdKeyId(
                        seedKeyId,
                        family,
                        account,
                        keyIndex,
                    ),
                    publicKey: familyHdPublicKey(family, account, keyIndex),
                    address: familyHdAddress(family, account, keyIndex),
                }
            },
            publicKeyOf: () => undefined,
            hdKeyPairId: (chainId, seedKeyId, { account, keyIndex }) =>
                familyHdKeyId(seedKeyId, familyOf(chainId), account, keyIndex),
            removeKey: async keyPairId => {
                removedKeys.push(keyPairId)
            },
        },
        scopeOn: chainId => ({ chainId, networkId: 'mainnet' as NetworkId }),
        activityCheckOf: () => async () => new Map(),
        walkWallet: async () => [],
        recordAuthorities: async () => {},
        ...overrides,
        removedKeys,
        attach: actions => {
            attached = actions
        },
    }
}
