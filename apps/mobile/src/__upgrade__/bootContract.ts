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

// Shared by the boot runner (inside vitest) and the orchestrator, so it
// imports only types and node built-ins.

import { readFileSync } from 'node:fs'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type {
    AccountKind,
    CapturePlatform,
} from '../../../../tools/release-fixtures/drivers/contract'
import type { SourcePatchName } from './faults/knownBugs'
import type { ProbeOutput, ProbeRequest } from './faults/contract'

export const BOOT_REQUEST_ENV = 'UPGRADE_BOOT_REQUEST'
export const BOOT_OUTPUT_FILE = 'boot.json'
export const BOOT_STATE_DIR = 'state'

export type SignTarget =
    | { subject: 'account'; address: string; kind: AccountKind }
    | { subject: 'passkey'; credentialId: string }

export interface BootRequest {
    setId: string
    platform: CapturePlatform
    /** Absolute fixture set directory. */
    setDir: string
    /** Absolute directory of a dumped state to seed from; null seeds from `setDir`'s fixture files. */
    seedDir: Nullable<string>
    /** Absolute directory the boot writes its output and state into. */
    outDir: string
    signers: SignTarget[]
    probe: ProbeRequest
    /** Fixed wall clock of every boot in one invocation, in ms since the epoch. */
    clockEpochMs: number
    patch: Nullable<SourcePatchName>
}

export interface SignCheck {
    target: SignTarget
    outcome: 'confirmed' | 'failed'
    reason: Nullable<string>
}

export interface BootOutput {
    initError: Nullable<string>
    events: ProbeOutput['events']
    signed: SignCheck[]
    probe: ProbeOutput
}

export const readBootRequest = (): BootRequest => {
    const path = process.env[BOOT_REQUEST_ENV]
    if (path === undefined || path === '') {
        throw new Error(`${BOOT_REQUEST_ENV} is not set`)
    }
    return JSON.parse(readFileSync(path, 'utf8')) as BootRequest
}
