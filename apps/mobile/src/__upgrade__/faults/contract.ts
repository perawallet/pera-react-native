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

// Shared by the boot (inside vitest) and the orchestrator, so it imports only
// types and node built-ins.

import type {
    Nullable,
    MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'

export const INJECTION_KINDS = [
    'read',
    'keychain-read',
    'write',
    'await',
] as const
export type InjectionKind = (typeof INJECTION_KINDS)[number]

export const FAULT_READ_REASONS = ['locked', 'corrupt', 'unavailable'] as const
export type FaultReadReason = (typeof FAULT_READ_REASONS)[number]

export type PointScope = 'migration' | 'boot'

export interface StopState {
    /** Absolute directory holding the stored state a process stopped here would leave. */
    dir: string
}

export type RecordedMigrationEvent = MigrationOutcomeEvent & {
    /** Set when the event is a verified delete: how many secrets it proved. */
    proved?: number
}

export interface InjectionPoint {
    kind: InjectionKind
    site: string
    scope: PointScope
    /** `path:line (function)` of the innermost repo frame. */
    frame: string
    occurrences: number
    /** Events reported before this point's first occurrence. */
    eventsBefore: number
    /** Only for `await` points. */
    stop: Nullable<StopState>
}

export type FaultSpec =
    | { kind: 'read' | 'keychain-read'; site: string; reason: FaultReadReason }
    | { kind: 'write'; site: string }

export interface ProbeRequest {
    dumpStops: boolean
    fault: Nullable<FaultSpec>
}

export interface ProbeOutput {
    points: InjectionPoint[]
    /** Events reported before the fault fired; null when it never did. */
    firedAtEvent: Nullable<number>
    events: RecordedMigrationEvent[]
}
