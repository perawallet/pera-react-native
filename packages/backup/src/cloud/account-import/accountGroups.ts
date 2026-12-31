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

import { BackupAccountType, isChainAddressPayload } from '../models'
import type { PulledAccount } from '../restore/pullBackupItems'

const IMPORT_STAGE_BY_FORMAT_KIND: Partial<Record<BackupAccountType, number>> =
    {
        [BackupAccountType.hdChain]: 1,
        [BackupAccountType.standaloneKey]: 2,
        [BackupAccountType.watch]: 3,
    }

/** An `hdChain` entry derives against the seed the pre-pass restored, and an
 *  entry of an earlier stage claims an address a later one shares: a watch
 *  entry goes last, or the account that signs would be the duplicate. */
const importStageOf = ({ addressPayload }: PulledAccount): number => {
    // A chain kind is the backup file's own string, so it never indexes the map.
    if (isChainAddressPayload(addressPayload)) return 0
    return IMPORT_STAGE_BY_FORMAT_KIND[addressPayload.type] ?? 0
}

/** The entries of one wallet account, in the order its record lists them.
 *  Groups run in order of their earliest stage. */
export const groupByAccount = (pulled: PulledAccount[]): PulledAccount[][] => {
    const groups = new Map<string, PulledAccount[]>()
    for (const entry of pulled) {
        groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry])
    }
    const earliestStage = (entries: PulledAccount[]) =>
        Math.min(...entries.map(importStageOf))
    return [...groups.values()].sort(
        (a, b) => earliestStage(a) - earliestStage(b),
    )
}

/** A seed-only entry restores the seed and creates no account to count. */
export const createsAccount = (entries: PulledAccount[]): boolean =>
    entries.some(
        ({ addressPayload }) =>
            addressPayload.type !== BackupAccountType.hdSeed,
    )
