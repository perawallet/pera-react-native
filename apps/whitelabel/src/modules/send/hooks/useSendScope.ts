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
    useSelectedAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import type { HoldingRowModel } from '@modules/portfolio'
import { useSendStore } from './useSendStore'

export type UseSendScopeResult = {
    asset: Nullable<HoldingRowModel>
    /** The asset's chain; the home chain stands in until an asset is picked. */
    scope: ChainScope
    account: Nullable<WalletAccount>
    senderAddress: Optional<string>
}

export const useSendScope = (): UseSendScopeResult => {
    const asset = useSendStore(state => state.asset)
    const homeScope = useHomeChainScope()
    const scope = useSelectedScope(asset?.chainId ?? homeScope.chainId)
    const account = useSelectedAccount()
    const senderAddress =
        account && asset
            ? chainAccountOf(account, asset.chainId)?.address
            : undefined
    return { asset, scope, account, senderAddress }
}
