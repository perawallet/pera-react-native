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

// lanekeep-ignore-next-line pera/no-chain-identity-in-shared-packages reason: PQ Enterprise runs Falcon wallets on Algorand alone, and chain-algorand isn't a dependency here
export const PQE_CHAIN_ID = 'algorand' satisfies ChainId

/** PQ Enterprise names a network `<family>-<network>`, e.g. `algorand-testnet`; a host may not run it. */
export const pqeNetworkOf = ({ chainId, networkId }: ChainScope): string =>
    `${chainId}-${networkId}`

/** PQ Enterprise's asset id: `<network>:native` or `<network>:asa:<id>`. */
export const pqeAssetOf = (
    network: string,
    assetId: string,
    isNative: boolean,
): string => (isNative ? `${network}:native` : `${network}:asa:${assetId}`)
