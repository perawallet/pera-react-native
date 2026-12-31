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
import type { ChainUi, ChainUiOverride } from '@modules/chain-ui'

// metro.config.js swaps this for the stub unless the baked CHAINS lists
// skeleton.
export const skeletonChainUi: Optional<ChainUi> = {}

export const skeletonChainUiOverrides: Optional<
    Partial<Record<'skeleton', ChainUiOverride>>
> = {}
