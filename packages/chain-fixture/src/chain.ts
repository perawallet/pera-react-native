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
    ChainScope,
    NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import { FIXTURE_CHAIN_ID } from '@perawallet/wallet-core-chain-contract/testing'

export { FIXTURE_CHAIN_ID }

export const FIXTURE_NATIVE_ASSET_ID: string = 'fx'
export const FIXTURE_TOKEN_ID: string = 'token-1'

export const fixtureScope = (networkId: NetworkId = 'mainnet'): ChainScope => ({
    chainId: FIXTURE_CHAIN_ID,
    networkId,
})

export const assertFixtureScope = (scope: ChainScope): void => {
    if (scope.chainId !== FIXTURE_CHAIN_ID) {
        throw new Error(`Not a fixturehex scope: ${scope.chainId}`)
    }
}
