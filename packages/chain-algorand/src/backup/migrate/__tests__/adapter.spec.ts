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

import { describe, expect, it } from 'vitest'
import { ALGORAND_CHAIN_ID } from '../../../chain-id'
import { algorandMigrationAdapter } from '../adapter'
import { recordLegacyAuthority } from '../buildKeylessAccount'
import { algorandLegacyPreferenceFlags } from '../legacyPreferenceFlags'
import {
    classifyLegacyAccountRoute,
    isKeylessLegacyAccount,
    migrateLegacyAccount,
} from '../migrateLegacyAccount'

describe('algorandMigrationAdapter', () => {
    it('serves the Algorand chain', () => {
        expect(algorandMigrationAdapter.chainId).toBe(ALGORAND_CHAIN_ID)
    })

    it('wires each member to its Algorand implementation', () => {
        expect(algorandMigrationAdapter).toMatchObject({
            migrateAccount: migrateLegacyAccount,
            isKeylessAccount: isKeylessLegacyAccount,
            classifyAccountRoute: classifyLegacyAccountRoute,
            recordLegacyAuthority,
            legacyPreferenceFlags: algorandLegacyPreferenceFlags,
        })
    })
})
