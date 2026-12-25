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

import { argon2idDerive, zeroBytes } from '@perawallet/wallet-core-kms'
import type { Scenario } from '../runner/types'

type KdfCandidate = {
    id: string
    title: string
    timeCost: number
    /** MiB. */
    memoryCost: number
}

// The PIN unlock KDF runs once per unlock attempt, twice over (the PIN slot
// and the duress slot are both derived every time), so a row's median times
// two is what one attempt costs. The first row is the planned cost; the
// others are the fallbacks if it is too slow on low-end phones.
const CANDIDATES: readonly KdfCandidate[] = [
    {
        id: 'unlock.argon2id-64mib-t3',
        title: 'Argon2id, 64 MiB, 3 passes (planned PIN cost)',
        timeCost: 3,
        memoryCost: 64,
    },
    {
        id: 'unlock.argon2id-64mib-t2',
        title: 'Argon2id, 64 MiB, 2 passes',
        timeCost: 2,
        memoryCost: 64,
    },
    {
        id: 'unlock.argon2id-32mib-t3',
        title: 'Argon2id, 32 MiB, 3 passes',
        timeCost: 3,
        memoryCost: 32,
    },
]

const PIN = new TextEncoder().encode('123456')
const SALT = Uint8Array.from({ length: 16 }, (_, i) => i)

const derives = (candidate: KdfCandidate): Scenario<void> => ({
    id: candidate.id,
    group: 'unlock',
    title: candidate.title,
    scales: ['S'],
    iterations: 5,
    warmup: 1,
    setup: async () => {},
    run: async () => {
        const derived = await argon2idDerive(PIN, SALT, {
            timeCost: candidate.timeCost,
            memoryCost: candidate.memoryCost,
            parallelism: 1,
            outputLength: 32,
        })
        zeroBytes(derived)
    },
})

export const unlockScenarios: Scenario[] = CANDIDATES.map(
    candidate => derives(candidate) as Scenario,
)
