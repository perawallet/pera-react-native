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

import { hasSecret, removeSecret } from '@perawallet/wallet-core-kms'
import {
    parseScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    logger,
    migrationId,
    reportMigrationOutcome,
    type MigrationOutcomeResult,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useCardSessionStore } from '../store/session-store'
import { useCardStore } from '../store/ux-store'
import {
    ACCESS_TOKEN_SECRET_ID,
    LEGACY_SESSION_SCOPE_KEY,
    REFRESH_TOKEN_SECRET_ID,
} from './secret-ids'

export type LegacyCardSessionEvidence = {
    hasUsedMainnet: boolean
    hasUsedTestNetwork: boolean
}

const reportSettleNetwork = (result: MigrationOutcomeResult): void =>
    reportMigrationOutcome({
        mechanism: 'persisted-store',
        migrationId: migrationId('card-session-store/settle-network'),
        operation: 'run',
        ...result,
    })

const LEGACY_IDS = [ACCESS_TOKEN_SECRET_ID, REFRESH_TOKEN_SECRET_ID]

type Verdict = 'keep' | 'drop' | 'defer'

const judge = (
    evidence: Nullable<LegacyCardSessionEvidence>,
    escrowScopeKey: Nullable<ChainScopeKey>,
    cardUserId: Nullable<string>,
): Verdict => {
    if (useCardSessionStore.getState().legacySession === 'unknown') {
        return 'defer'
    }
    if (evidence === null) return 'defer'
    // adoptCardUser drops the escrow card when another Baanx user signs in, so
    // the two together name the signed-in user's network.
    if (cardUserId !== null && escrowScopeKey !== null) {
        return escrowScopeKey === LEGACY_SESSION_SCOPE_KEY ? 'keep' : 'drop'
    }
    const isOnlyEverMainnet =
        (escrowScopeKey === null ||
            escrowScopeKey === LEGACY_SESSION_SCOPE_KEY) &&
        evidence.hasUsedMainnet &&
        !evidence.hasUsedTestNetwork
    if (isOnlyEverMainnet) return 'keep'
    const hasNoDevice = !evidence.hasUsedMainnet && !evidence.hasUsedTestNetwork
    return hasNoDevice ? 'defer' : 'drop'
}

const settle = async (
    evidence: Nullable<LegacyCardSessionEvidence>,
): Promise<void> => {
    const { legacySession, setAuthenticated } = useCardSessionStore.getState()
    if (legacySession === 'settled') return

    const legacyScope: ChainScope = parseScopeKey(LEGACY_SESSION_SCOPE_KEY)
    if (!LEGACY_IDS.some(hasSecret)) {
        setAuthenticated(legacyScope, false)
        return
    }

    const { escrowCardScopeKey, cardUserId } = useCardStore.getState()
    // Leftovers of a logout are removed without asking whose they were.
    const verdict =
        legacySession === 'signed-out'
            ? 'drop'
            : judge(evidence, escrowCardScopeKey, cardUserId)

    if (verdict === 'defer') {
        reportSettleNetwork({ outcome: 'deferred', reason: 'not-hydrated' })
        return
    }
    if (verdict === 'keep') {
        setAuthenticated(legacyScope, true)
        return
    }
    for (const id of LEGACY_IDS) {
        await removeSecret(id)
    }
    // removeSecret swallows its errors.
    if (LEGACY_IDS.some(hasSecret)) {
        reportSettleNetwork({ outcome: 'failed', reason: 'write-failed' })
        return
    }
    setAuthenticated(legacyScope, false)
}

/**
 * Decides which network the pre-per-network token slot belongs to, from what
 * the device remembers. Runs at boot, after the card, session, device and
 * network stores have hydrated; pass null when one of them hasn't, or fell back
 * to its defaults. Never throws.
 */
export const settleLegacyCardSession = async (
    evidence: Nullable<LegacyCardSessionEvidence>,
): Promise<void> => {
    try {
        await settle(evidence)
    } catch (error) {
        logger.warn('Card session settle failed', { error })
        reportSettleNetwork({ outcome: 'failed', reason: 'threw' })
    }
}
