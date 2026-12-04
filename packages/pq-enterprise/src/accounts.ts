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
    buildAccount,
    hasCustody,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { PqeWallet } from '@perawallet/wallet-extension-pq-enterprise'
import { PQE_CHAIN_ID } from './network'

/** Adds each wallet as a Pera account, or returns the account already holding it. */
export const addPqeAccounts = (wallets: PqeWallet[]): WalletAccount[] =>
    wallets.map(wallet => {
        const { accounts, addAccount } = useAccountsStore.getState()
        const held = accounts.find(
            account =>
                hasCustody(account, 'pqEnterprise') &&
                account.custody.walletId === wallet.id,
        )
        return (
            held ??
            addAccount(
                buildAccount({
                    name: wallet.name ?? '',
                    custody: { kind: 'pqEnterprise', walletId: wallet.id },
                    chainId: PQE_CHAIN_ID,
                    chains: { [PQE_CHAIN_ID]: { address: wallet.address } },
                }),
            )
        )
    })
