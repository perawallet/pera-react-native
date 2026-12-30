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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { fixtureScope } from './chain'

// The fixture keeps its own record of authorities: the accounts store keys them
// by scope, and a scope key only takes a shipped chain id.
const authorities = new Map<string, string>()

const authorityKey = (scope: ChainScope, address: string): string =>
    `${scope.networkId}:${address}`

export const seedFixtureAuthority = (
    address: string,
    authorityAddress: string,
    scope: ChainScope = fixtureScope(),
): void => {
    authorities.set(authorityKey(scope, address), authorityAddress)
}

export const fixtureAuthorityAt = (
    scope: ChainScope,
    address: string,
): Optional<string> => authorities.get(authorityKey(scope, address))
