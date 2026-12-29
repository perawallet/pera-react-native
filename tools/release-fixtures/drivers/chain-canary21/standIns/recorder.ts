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

import type { KeychainEntry, MmkvValue, RunOutput } from '../../contract'
import { captureSeed } from './seed'

// What the native stand-ins hold now, so the run output is the final state and
// not a log of every write.
// A seeded run starts holding the seed, so that what the boot never rewrites is
// still in its output.
const mmkv: Record<string, Record<string, MmkvValue>> = captureSeed()?.mmkv ??
{}
const keychain: Record<string, KeychainEntry> = captureSeed()?.keychain ?? {}
let writes = 0

export const recordMmkv = (
    id: string,
    key: string,
    value: MmkvValue | undefined,
): void => {
    writes += 1
    const instance = (mmkv[id] ??= {})
    if (value === undefined) delete instance[key]
    else instance[key] = value
}

export const recordKeychain = (
    service: string,
    entry: KeychainEntry | undefined,
): void => {
    writes += 1
    if (entry === undefined) delete keychain[service]
    else keychain[service] = entry
}

/** Grows with every write to MMKV or the Keychain, so a quiet period is observable. */
export const writeCount = (): number => writes

export const recordedOutput = (): Omit<RunOutput, 'unhandledRequests'> => ({
    mmkv: structuredClone(mmkv),
    keychain: structuredClone(keychain),
})
