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

import { hasSecret } from '@perawallet/wallet-core-kms'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useCardSessionStore } from '../store/session-store'
import {
    cardSessionSlotFor,
    LEGACY_SESSION_SCOPE_KEY,
    type CardSessionSlot,
} from './secret-ids'

/** The slot a network may be read from, or null while its owner isn't known. */
export const readableCardSessionSlot = (
    scope: ChainScope,
): Nullable<CardSessionSlot> => {
    const isUnsettled =
        toScopeKey(scope) === LEGACY_SESSION_SCOPE_KEY &&
        useCardSessionStore.getState().legacySession !== 'settled'
    return isUnsettled ? null : cardSessionSlotFor(scope)
}

/**
 * Whether a usable card access token is in the keystore. Unlike the persisted
 * sign-in flags, this reflects the real session, so use it to gate entry into
 * authenticated card screens (a stale flag can outlive the token).
 */
export const hasCardSession = (scope: ChainScope): boolean => {
    const slot = readableCardSessionSlot(scope)
    return slot !== null && hasSecret(slot.accessTokenId)
}
