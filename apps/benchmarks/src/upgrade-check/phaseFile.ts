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

import { File, Paths } from 'expo-file-system'
import type { Optional } from '@perawallet/wallet-core-shared'
import { UPGRADE_CHECK_PHASES, type UpgradeCheckPhase } from './protocol'

// Synchronous on purpose: truncateOnLaunch reads the phase while the entry's
// imports run, before anything is rendered or awaited.
const PHASE_FILE = 'upgrade-check-phase'
const SEED_FILE = 'upgrade-check-seed.json'

export type SeedSnapshot = {
    /** Key count of each MMKV instance, by instance id. */
    pairs: Record<string, number>
    accounts: number
    keys: number
}

const documentFile = (name: string): File => new File(Paths.document, name)

export const readPhase = (): UpgradeCheckPhase => {
    try {
        const file = documentFile(PHASE_FILE)
        if (!file.exists) return 'sqlite'
        const phase = file.textSync().trim()
        return (UPGRADE_CHECK_PHASES as readonly string[]).includes(phase)
            ? (phase as UpgradeCheckPhase)
            : 'sqlite'
    } catch {
        return 'sqlite'
    }
}

export const writePhase = (phase: UpgradeCheckPhase): void => {
    const file = documentFile(PHASE_FILE)
    file.create({ overwrite: true })
    file.writeSync(phase)
}

export const clearPhase = (): void => {
    const file = documentFile(PHASE_FILE)
    if (file.exists) file.delete()
}

export const writeSeedSnapshot = (seed: SeedSnapshot): void => {
    const file = documentFile(SEED_FILE)
    file.create({ overwrite: true })
    file.writeSync(JSON.stringify(seed))
}

export const readSeedSnapshot = (): Optional<SeedSnapshot> => {
    try {
        const file = documentFile(SEED_FILE)
        return file.exists
            ? (JSON.parse(file.textSync()) as SeedSnapshot)
            : undefined
    } catch {
        return undefined
    }
}
