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

import type { NameServiceChainAdapter } from '@perawallet/wallet-core-names'
import { fixtureCodec } from '@perawallet/wallet-core-chain-contract/testing'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import { findOnFixtureNode, type FixtureNodeName } from '../node-client'

const NAME = /^[a-z0-9-]+\.fx$/

export const fixtureNameServiceAdapter: Complete<NameServiceChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    // The service ids are a closed list; the fixture takes one of them.
    service: 'nfd',
    isValidAddress: address => fixtureCodec.isValid(address),
    normalizeName: name => {
        const normalized = name.trim().toLowerCase()
        return NAME.test(normalized) ? normalized : undefined
    },
    verifyForwardResolution: async ({ name, address, scope, signal }) => {
        assertFixtureScope(scope)
        try {
            const record = await findOnFixtureNode<FixtureNodeName>(
                `/names/${encodeURIComponent(name)}`,
                { signal },
            )
            if (!record) return 'expired'
            return fixtureCodec.areEqual(record.address, address)
                ? 'verified'
                : 'mismatch'
        } catch (error) {
            if (signal?.aborted) throw error
            return 'unavailable'
        }
    },
}
