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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import type { LegacyWalletConnectV1Session } from '@perawallet/wallet-extension-platform'
import {
    buildWalletConnectV1Connection,
    createKeystoreSessionKeyStore,
    isWalletConnectV1Connection,
    toPeer,
    type WalletConnectV1Connection,
    type WalletConnectV1SessionKeyStore,
} from '@perawallet/wallet-core-walletconnect'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { toError, type Nullable } from '@perawallet/wallet-core-shared'
import { migratedAddressOf } from './accountStoreOps'

export type WalletConnectMigrationResult = {
    imported: number
    skipped: number
    /** Client ids of skipped sessions that need an account whose import failed; set only when there are any. */
    waiting?: string[]
}

export type WalletConnectMigrationOptions = {
    sessionKeys?: WalletConnectV1SessionKeyStore
    /** Addresses whose accounts failed to import and are retried. */
    failedAddresses?: readonly string[]
    /** Takes only these sessions: the others were already decided, and the user may have ended them since. */
    onlyClientIds?: Nullable<readonly string[]>
}

/**
 * Android exports `date_time_stamp` (epoch seconds) under the `dateTimestampMs`
 * name — apply the same seconds-vs-ms guard the passkey model uses.
 */
const normalizeTimestampMs = (value: number): number =>
    value > 0 && value < 10_000_000_000 ? value * 1000 : value

type ParsedSessionMeta = {
    bridge: Nullable<string>
    key: Nullable<string>
    topic: Nullable<string>
}

const parseSessionMeta = (json: string): ParsedSessionMeta => {
    try {
        const parsed: unknown = JSON.parse(json)
        if (parsed === null || typeof parsed !== 'object') {
            return { bridge: null, key: null, topic: null }
        }
        const meta = parsed as Record<string, unknown>
        return {
            bridge: typeof meta.bridge === 'string' ? meta.bridge : null,
            key: typeof meta.key === 'string' ? meta.key : null,
            topic: typeof meta.topic === 'string' ? meta.topic : null,
        }
    } catch {
        // allow-swallow: an unparseable session meta leaves no bridge, key or topic, so the session is rejected as invalid
        return { bridge: null, key: null, topic: null }
    }
}

/**
 * `key` is the raw session key, held only long enough to hand to the
 * session-key store; nothing past that carries secret material without a `secretRef`.
 */
type ReconstructedLegacySession = {
    clientId: string
    peerId: string
    bridge: string
    topic: string
    key: string
    chainId: number
    accounts: string[]
    handshakeId?: number
    createdAt: number
    peer: WalletConnectV1Connection['peer']
}

type ResolvedSessionFields = {
    bridge: Nullable<string>
    topic: Nullable<string>
    key: Nullable<string>
    clientId: Nullable<string>
    peerId: Nullable<string>
    chainId: Nullable<number>
    accounts: string[]
}

type ValidSessionFields = {
    [K in keyof ResolvedSessionFields]: NonNullable<ResolvedSessionFields[K]>
}

const isSessionValid = (
    fields: ResolvedSessionFields,
): fields is ValidSessionFields =>
    Boolean(
        fields.bridge &&
        fields.topic &&
        fields.key &&
        fields.clientId &&
        fields.peerId &&
        fields.chainId != null &&
        fields.accounts.length > 0,
    )

const toConnection = (
    legacy: LegacyWalletConnectV1Session,
): Nullable<ReconstructedLegacySession> => {
    const meta = parseSessionMeta(legacy.sessionMetaJson)
    const fields: ResolvedSessionFields = {
        bridge: meta.bridge,
        topic: meta.topic,
        key: legacy.currentKey ?? meta.key,
        clientId: legacy.clientId,
        peerId: legacy.peerId,
        chainId: legacy.chainId,
        accounts: legacy.approvedAccounts?.length
            ? legacy.approvedAccounts
            : legacy.connectedAccounts,
    }

    if (!isSessionValid(fields)) {
        return null
    }

    const { bridge, topic, key, clientId, peerId, chainId, accounts } = fields

    return {
        clientId,
        peerId,
        bridge,
        topic,
        key,
        chainId,
        accounts,
        // Omitted rather than defaulted to 0: the v1 handler's replay guard tests `!== undefined`.
        handshakeId:
            typeof legacy.handshakeId === 'number'
                ? legacy.handshakeId
                : undefined,
        createdAt: normalizeTimestampMs(legacy.dateTimestampMs),
        peer: toPeer(legacy.peerMeta),
    }
}

/**
 * Native-app (iOS/Android) session exports; each session key goes into the
 * keystore behind a `secretRef`. Only sessions whose every account has already
 * been migrated are imported: one authorised for an address the wallet does not
 * hold would be unusable and misleading.
 */
export const migrateWalletConnect = async (
    sessions: LegacyWalletConnectV1Session[],
    chainId: ChainId,
    options: WalletConnectMigrationOptions = {},
): Promise<WalletConnectMigrationResult> => {
    const result: WalletConnectMigrationResult = { imported: 0, skipped: 0 }
    if (sessions.length === 0) {
        return result
    }

    const migratedAddresses = new Set(
        useAccountsStore
            .getState()
            .accounts.map(account => migratedAddressOf(account, chainId)),
    )

    const sessionKeys = options.sessionKeys ?? createKeystoreSessionKeyStore()
    const store = getProvider().connections.store
    const existing = await store.list()
    const seenIds = new Set(existing.map(connection => connection.id))
    const seenTopics = new Set(
        existing
            .filter(isWalletConnectV1Connection)
            .map(connection => connection.metadata.handshakeTopic),
    )

    const failedAddresses = new Set(options.failedAddresses)
    const waiting: string[] = []

    // An I/O failure must not be folded into `skipped`: the caller stamps the
    // step complete whenever nothing escapes, which would orphan an already
    // committed session key with no retry path. Attempt the rest, then rethrow.
    let firstFailure: Nullable<Error> = null
    const migratedAt = Date.now()

    for (const session of sessions) {
        const reconstructed = toConnection(session)
        // Decided, and counted, by the run that left the others waiting.
        if (
            reconstructed &&
            options.onlyClientIds?.includes(reconstructed.clientId) === false
        ) {
            continue
        }
        if (
            !reconstructed ||
            seenIds.has(reconstructed.clientId) ||
            seenTopics.has(reconstructed.topic)
        ) {
            result.skipped += 1
            continue
        }
        const missing = reconstructed.accounts.filter(
            address => !migratedAddresses.has(address),
        )
        if (missing.length > 0) {
            result.skipped += 1
            if (missing.every(address => failedAddresses.has(address))) {
                waiting.push(reconstructed.clientId)
            }
            continue
        }

        try {
            const secretRef = await sessionKeys.commit(
                reconstructed.clientId,
                reconstructed.key,
            )

            const connection = buildWalletConnectV1Connection({
                clientId: reconstructed.clientId,
                peer: reconstructed.peer,
                accounts: reconstructed.accounts,
                secretRef,
                createdAt: reconstructed.createdAt,
                // The native export has no activity time; its creation date would let
                // the idle rule end a session still in use. The cost is that migrated
                // rows tie in the list's last-active ordering, which `createdAt` kept.
                lastActiveAt: migratedAt,
                metadata: {
                    bridge: reconstructed.bridge,
                    handshakeTopic: reconstructed.topic,
                    peerId: reconstructed.peerId,
                    chainId: reconstructed.chainId,
                    handshakeId: reconstructed.handshakeId,
                },
            })
            await store.upsert(connection)

            seenIds.add(reconstructed.clientId)
            seenTopics.add(reconstructed.topic)
            result.imported += 1
        } catch (error) {
            // allow-swallow: the first failure is kept and rethrown below
            firstFailure ??= toError(error)
        }
    }

    if (firstFailure) throw firstFailure

    return waiting.length > 0 ? { ...result, waiting } : result
}
