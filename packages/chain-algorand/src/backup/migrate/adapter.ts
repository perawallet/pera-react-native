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

import type { MigrationChainAdapter } from '@perawallet/wallet-core-migrate'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { recordLegacyAuthority } from './buildKeylessAccount'
import { algorandLegacyPreferenceFlags } from './legacyPreferenceFlags'
import { legacySecretProof } from './legacySecretProof'
import {
    classifyLegacyAccountRoute,
    isKeylessLegacyAccount,
    migrateLegacyAccount,
} from './migrateLegacyAccount'

export const algorandMigrationAdapter: MigrationChainAdapter = {
    chainId: ALGORAND_CHAIN_ID,
    migrateAccount: migrateLegacyAccount,
    isKeylessAccount: isKeylessLegacyAccount,
    classifyAccountRoute: classifyLegacyAccountRoute,
    recordLegacyAuthority,
    legacySecretProof,
    legacyPreferenceFlags: algorandLegacyPreferenceFlags,
}
