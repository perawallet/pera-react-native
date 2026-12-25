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

import {
    assertBip44PathMatches,
    type HdIndex,
} from '@perawallet/wallet-core-accounts'

/** Algorand's SLIP-0044 coin type. */
export const ALGORAND_COIN_TYPE = 283

export const assertAlgorandBip44PathMatches = (
    path: string,
    index: HdIndex,
): void => assertBip44PathMatches(path, index, ALGORAND_COIN_TYPE)
