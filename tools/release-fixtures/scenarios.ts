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

import { ACCOUNT_KINDS } from './drivers/contract.js'
import type { AccountKind, ScenarioId } from './drivers/contract.js'

export interface Scenario {
    id: ScenarioId
    kinds: readonly AccountKind[]
}

// A passkey is derived from an HD seed, so its scenario holds one too.
export const SCENARIOS: readonly Scenario[] = [
    { id: 'hd', kinds: ['hd'] },
    { id: 'algo25', kinds: ['algo25'] },
    { id: 'watch', kinds: ['watch'] },
    { id: 'ledger', kinds: ['ledger'] },
    { id: 'joint', kinds: ['joint'] },
    { id: 'passkey', kinds: ['hd', 'passkey'] },
    { id: 'mix', kinds: ACCOUNT_KINDS },
]
