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

import { addressKeyOf } from '@perawallet/wallet-core-chain-contract'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

export type ConnectionId = string

export type ConnectionKind =
    | 'walletconnect-v1'
    | 'walletconnect-v2'
    | (string & {})

export type ConnectionPeerVerificationStatus =
    | 'valid'
    | 'mismatch'
    | 'unknown'
    | 'scam'

export interface ConnectionPeerVerification {
    status: ConnectionPeerVerificationStatus
    /**
     * Origin the transport attested (`https://dapp.example`). Absent when
     * `status` is `'unknown'`: nothing attested one.
     */
    verifiedOrigin?: string
}

export interface ConnectionPeer {
    name: string
    url?: string
    description?: string
    icons?: string[]
    /**
     * The transport's own check of where the peer really runs; every other
     * field is peer-asserted. Absent when the transport cannot attest an origin.
     */
    verification?: ConnectionPeerVerification
}

export type ConnectionOriginSource = 'external-browser' | 'in-app' | 'qr'

/**
 * Post-action sheets key off this: `'external-browser'` gets the "Return to the
 * dApp" hand-off, `'in-app'` suppresses the sheets (the dApp is right behind
 * them), `'qr'` keeps the plain sheet. On the base record because origin is kind-agnostic.
 */
export interface ConnectionOrigin {
    /** Absent for a pairing a browser-extension page started; see `requesterOrigin`. */
    source?: ConnectionOriginSource
    /** iOS wrapper's `browser=` hint; absent on Android (raw wc: intent). */
    browserName?: string
    /**
     * Browser-verified origin of the extension tab that started the pairing.
     * Unlike `peer.url` a page cannot forge it, so every later approval shows it.
     */
    requesterOrigin?: string
}

/**
 * Never holds secret material: a kind that needs one (v1's session key) stores
 * it in the keystore and references it by `secretRef`.
 */
export interface Connection {
    id: ConnectionId
    kind: ConnectionKind
    /** User-visible label; defaults to `peer.name`. */
    name: string
    peer: ConnectionPeer
    /** Addresses this connection is authorised to act for. */
    accounts: string[]
    /** Keystore `secret-key` entry id, when the kind requires one. */
    secretRef?: string
    status: 'active' | 'inactive'
    createdAt: number
    lastActiveAt: number
    /**
     * When each address was last granted, keyed by `addressKeyOf`, in epoch ms.
     * Approval and an account switch stamp it; `createdAt` stands in for an
     * address with no stamp.
     */
    accountsGrantedAt?: Record<string, number>
    /** Kind-specific data. Narrowed by consumers via the `kind` discriminant. */
    metadata?: Record<string, unknown>
    /** Recorded once at approval time; absent for a connection that predates it. */
    origin?: ConnectionOrigin
}

/** `previous` with each of `granted` stamped as granted at `at`. */
export const withAccountsGranted = (
    previous: Optional<Record<string, number>>,
    granted: readonly string[],
    at: number,
): Record<string, number> => ({
    ...previous,
    ...Object.fromEntries(granted.map(address => [addressKeyOf(address), at])),
})

export const accountGrantedAt = (
    connection: Pick<Connection, 'accountsGrantedAt' | 'createdAt'>,
    address: string,
): number => {
    const grantedAt = connection.accountsGrantedAt?.[addressKeyOf(address)]
    return typeof grantedAt === 'number' ? grantedAt : connection.createdAt
}

/** Minimal synchronous KV surface the store persists through. */
export interface ConnectionPersistence {
    getItem(key: string): Nullable<string>
    setItem(key: string, value: string): void
    removeItem(key: string): void
    /** Reclaim append-log residue after removing a sensitive value. */
    trim?(): void
}

export interface ConnectionStoreAPI {
    list(): Promise<Connection[]>
    get(id: ConnectionId): Promise<Optional<Connection>>
    upsert(connection: Connection): Promise<void>
    remove(id: ConnectionId): Promise<void>
    clear(): Promise<void>
    /** Notified after every mutation. Returns an unsubscribe function. */
    subscribe(listener: (connections: Connection[]) => void): () => void
}

const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(item => typeof item === 'string')

/** Persisted records can be stale or half-migrated, so every read validates. */
export const isConnection = (value: unknown): value is Connection => {
    if (value === null || typeof value !== 'object') return false
    const c = value as Record<string, unknown>
    return (
        typeof c.id === 'string' &&
        typeof c.kind === 'string' &&
        typeof c.name === 'string' &&
        typeof c.peer === 'object' &&
        c.peer !== null &&
        typeof (c.peer as Record<string, unknown>).name === 'string' &&
        isStringArray(c.accounts) &&
        (c.status === 'active' || c.status === 'inactive') &&
        typeof c.createdAt === 'number' &&
        typeof c.lastActiveAt === 'number'
    )
}
