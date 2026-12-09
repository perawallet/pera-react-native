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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'

/**
 * The brand's chains, in brand order. Throws rather than dropping a brand chain
 * the build doesn't enable: that's a misbuilt brand (CHAINS or an RPC URL
 * missing at generate-config time), not something to ship quietly.
 */
export const resolveBrandChains = (
    brandChains: readonly ChainId[],
    enabled: readonly ChainId[],
): ChainId[] => {
    const missing = brandChains.filter(chainId => !enabled.includes(chainId))
    if (missing.length > 0) {
        throw new Error(
            `Brand chains ${missing.map(id => `"${id}"`).join(', ')} are not enabled in this build; set CHAINS (and each chain's RPC URLs) when generating config`,
        )
    }
    return [...brandChains]
}
