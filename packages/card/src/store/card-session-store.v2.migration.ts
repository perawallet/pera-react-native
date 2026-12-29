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

import type { Nullable } from '@perawallet/wallet-core-shared'
import type { LegacyCardSession } from '../models'

// The v1 flag didn't say which network it was for. Boot settles that
// (session/settleLegacyCardSession.ts); until then the old slot isn't read.
const legacySessionFrom = (persisted: unknown): LegacyCardSession => {
    const flag = (persisted as Nullable<{ isAuthenticated?: unknown }>)
        ?.isAuthenticated
    if (flag === true) return 'signed-in'
    return flag === false ? 'signed-out' : 'unknown'
}

export const migrateCardSessionState = (
    persisted: unknown,
    version: number,
): unknown => {
    if (version >= 2) return persisted
    return {
        authenticatedScopeKeys: [],
        legacySession: legacySessionFrom(persisted),
    }
}
