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

import { readPhase } from './phaseFile'
import type { UpgradeCheckPhase } from './protocol'
import {
    TRUNCATED_INSTANCES,
    truncateKeyValueFile,
    type TruncationRecord,
} from './keyValueTruncation'

export type LaunchTruncation = {
    phase: UpgradeCheckPhase
    truncation?: TruncationRecord
    error?: string
}

const truncateForPhase = (): LaunchTruncation => {
    const phase = readPhase()
    if (!(phase in TRUNCATED_INSTANCES)) return { phase }
    const instanceId =
        TRUNCATED_INSTANCES[phase as keyof typeof TRUNCATED_INSTANCES]
    try {
        return { phase, truncation: truncateKeyValueFile(instanceId) }
    } catch (error) {
        return {
            phase,
            error: error instanceof Error ? error.message : 'truncation failed',
        }
    }
}

// Runs when the entry imports it, ahead of every module that opens an MMKV
// instance: the entry must import this before anything else that loads the
// wallet packages (apps/mobile/__tests__/entry-upgrade-check.spec.ts).
export const launchTruncation: LaunchTruncation = truncateForPhase()
