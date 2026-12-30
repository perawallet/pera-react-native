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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '../chain-id'

const ARC59_APPS: Readonly<
    Record<string, { appId: bigint; appAddress: string }>
> = {
    mainnet: {
        appId: 2_449_590_623n,
        appAddress:
            'EZRVNZFJGOUZC67FUMEC7ZMVP232TPICFTQCVZ6EQEIRRT3TIHSKZULRNI',
    },
    testnet: {
        appId: 643_020_148n,
        appAddress:
            'YIIC6GF4DUJYZTYTZ5UEOAXONUUKZRDFOTV4EKSGD5E7BYE6EE3IVPYEDQ',
    },
}

/**
 * ARC-59 inbox app id/address for `scope`, or `null` where the inbox app is not
 * deployed. Never fall back to another network's ids: a group built against
 * them aims a wrong app id at the real chain's algod and fails opaquely.
 */
export const getArc59Config = (
    scope: ChainScope,
): Nullable<{ appId: bigint; appAddress: string }> =>
    scope.chainId === ALGORAND_CHAIN_ID
        ? (ARC59_APPS[scope.networkId] ?? null)
        : null
