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
    EnsureCanReceive,
    RampChainAdapter,
} from '@perawallet/wallet-core-onramp'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import { fromFixtureRouterAssetId } from '../router-asset-id'

// Nothing has to be prepared on chain; the caller's confirmation still counts.
const ensureCanReceive: EnsureCanReceive = async ({
    scope,
    assetId,
    confirm,
}) => {
    assertFixtureScope(scope)
    if (!confirm) return true
    return (await confirm({ assetId, isSponsored: false })) !== false
}

export const fixtureRampAdapter: Complete<RampChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    fromRouterAssetId: fromFixtureRouterAssetId,
    useEnsureCanReceive: () => ensureCanReceive,
    isBuyLimitedToDestinations: true,
}
