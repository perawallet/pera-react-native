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
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { buildAccount } from '../credentials'
import { holdsAddressOn } from '../store/accountListRules'
import type { AccountUseCaseDeps } from './types'

export const addDelegatedWatchAccounts = async (
    deps: Pick<AccountUseCaseDeps, 'store' | 'recordAuthorities'>,
    sourceAddress: string,
    addresses: string[],
    scope: ChainScope,
): Promise<number> => {
    const { chainId } = scope
    const unheld = () =>
        addresses.filter(
            address => !holdsAddressOn(deps.store().accounts, address, chainId),
        )
    const candidates = unheld()
    if (candidates.length === 0) return 0

    await deps.recordAuthorities({
        [toScopeKey(scope)]: Object.fromEntries(
            candidates.map(address => [address, sourceAddress]),
        ),
    })
    // Filtered again: an account can arrive during the write.
    const watchAccounts = unheld().map(address =>
        buildAccount({
            custody: { kind: 'watch' },
            chainId,
            chains: { [chainId]: { address } },
        }),
    )
    deps.store().addAccounts(watchAccounts)
    return watchAccounts.length
}
