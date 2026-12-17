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

import type { CapturedSnapshot } from '../../release-fixtures/snapshot.js'

export interface DecisionRecord {
    register: string
    id: string
}

const LEDGER_INSTANCE = 'pera-provider-migrations'
const DECLINED_PREFIX = 'com.perawallet.wallet/declined-records/'
const GATE_INSTANCE = 'mmkv.default'
const GATE_KEY = 'migration-gate-store'

const idsOf = (raw: unknown): string[] => {
    if (typeof raw !== 'string') return ['<unreadable>']
    try {
        const parsed: unknown = JSON.parse(raw)
        if (!Array.isArray(parsed)) return ['<unreadable>']
        return parsed.filter((id): id is string => typeof id === 'string')
    } catch {
        return ['<unreadable>']
    }
}

const wipeBlockIsSet = (raw: unknown): boolean => {
    if (typeof raw !== 'string') return false
    try {
        const blob = JSON.parse(raw) as {
            state?: { legacyWipeBlock?: unknown }
        }
        const block = blob.state?.legacyWipeBlock
        return block !== undefined && block !== null
    } catch {
        return false
    }
}

/**
 * What a snapshot records as a decision a later launch will not revisit: the
 * ids each module declined, and a refused legacy wipe.
 */
export const decisionRecordsOf = (
    snapshot: CapturedSnapshot,
): DecisionRecord[] => {
    const records: DecisionRecord[] = []
    for (const [key, value] of Object.entries(
        snapshot.mmkv[LEDGER_INSTANCE] ?? {},
    )) {
        if (!key.startsWith(DECLINED_PREFIX)) continue
        const module = key.slice(DECLINED_PREFIX.length)
        for (const id of idsOf(value)) {
            records.push({ register: `declined/${module}`, id })
        }
    }
    if (wipeBlockIsSet(snapshot.mmkv[GATE_INSTANCE]?.[GATE_KEY])) {
        records.push({ register: 'legacy-wipe-block', id: 'set' })
    }
    return records
}
