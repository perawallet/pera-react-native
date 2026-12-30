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
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import type { PeraService, PeraServices } from '../pera-services'

export type ScopeConfigRow<C extends ChainId, Chain> = {
    scope: ChainScope & { chainId: C }
    /** The deployment serving the scope's chain data; absent where none does. */
    deployment: WalletMode | undefined
    /** Absent while the build carries no endpoint for the scope. */
    chain: Chain | undefined
    peraServices: PeraServices
    services: ReadonlySet<PeraService>
    /** Whether a saved custom node overlays `chain`; its endpoints are Algorand's shape. */
    acceptsCustomNode: boolean
    /** The node URLs registration hands the chain; unset for Algorand, which reads its own. */
    endpoints?: readonly string[]
}
