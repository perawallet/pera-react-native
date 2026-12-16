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

import { join } from 'node:path'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    readSnapshot,
    type CapturedSnapshot,
} from '../../../../../tools/release-fixtures/snapshot'
import { readBootRequest } from '../bootContract'

let cached: Optional<CapturedSnapshot>

/** The state this boot starts from: a dumped state, else the fixture set itself. */
export const seedSnapshot = (): CapturedSnapshot => {
    if (cached === undefined) {
        const { seedDir, setDir } = readBootRequest()
        cached = readSnapshot(seedDir ?? setDir)
    }
    return cached
}

export const sqliteDir = (): string => join(readBootRequest().outDir, 'sqlite')
