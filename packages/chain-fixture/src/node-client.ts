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

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

// The fake node every adapter reads, over `fetch`, so a spec arranges its
// answers with msw or a stubbed `fetch`. Amounts are base-unit strings.

export const FIXTURE_NODE_URL: string = 'https://fixturehex.test'

const DEADLINE_MS = 10_000

/** `GET /accounts/:address` */
export interface FixtureNodeAccount {
    balance: string
    /** Held tokens, keyed by asset id. */
    assets: Record<string, string>
    authority?: string
}

/** `GET /accounts/:address/delegates` */
export interface FixtureNodeDelegates {
    addresses: string[]
}

/** `GET /assets/:id` */
export interface FixtureNodeAsset {
    id: string
    name: string
    unitName: string
    decimals: number
    totalSupply: string
    creator: string
    /** Per whole unit. */
    usdPrice: Nullable<string>
}

/** `GET /assets?query=:query` */
export interface FixtureNodeSearch {
    assets: FixtureNodeAsset[]
}

export interface FixtureNodeTransaction {
    id: string
    from: string
    to: string
    assetId: string
    amount: string
    /** Base units of the native asset. */
    fee: string
    /** Unix ms. */
    timestamp: number
}

/** `GET /accounts/:address/transactions` */
export interface FixtureNodePage {
    transactions: FixtureNodeTransaction[]
    next?: string
}

/** `GET /accounts/:address/gap`: the sequence number nothing holds, if any. */
export interface FixtureNodeGap {
    sequence: Nullable<number>
}

/** `GET /accounts/:address/approvals` */
export interface FixtureNodeApprovals {
    approvals: { assetId: string; spender: string; amount?: string }[]
}

/** `GET /accounts/:address/inbox` */
export interface FixtureNodeInbox {
    requests: { assetId: string; amount: string; sender: string }[]
}

/** `POST /transactions`: 409 is already known, 400 is refused. */
export interface FixtureNodeSubmission {
    ids: string[]
}

/** `GET /transactions/:id` */
export interface FixtureNodeStatus {
    isConfirmed: boolean
}

/** `GET /names/:name` */
export interface FixtureNodeName {
    address: string
}

/** `GET /cards/:cardAddress` */
export interface FixtureNodeCard {
    owner: string
}

/** `GET /accounts/:address/auto-draw` */
export interface FixtureNodeAutoDraw {
    isEnabled: boolean
}

/** `GET /accounts/:address/withdrawal` */
export interface FixtureNodeWithdrawal {
    card: string
    asset: string
    amount: string
    /** Unix seconds. */
    createdAt: number
    nonce: string
}

/** `GET <nodeUrl>/genesis`, on a node the caller names. */
export interface FixtureNodeGenesis {
    genesisHash: string
    genesisId: string
}

/**
 * The device app, emulated by the node: `GET /device/version`,
 * `GET /device/accounts/:index` and `POST /device/accounts/:index/sign`.
 */
export interface FixtureNodeDeviceVersion {
    major: number
    minor: number
    patch: number
}

export interface FixtureNodeDeviceKey {
    publicKey: number[]
}

export interface FixtureNodeDeviceSignature {
    signature: number[]
}

export type FixtureNodeFailure = Error & { status: number; code: string }

export const isFixtureNodeFailure = (
    error: unknown,
): error is FixtureNodeFailure =>
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number' &&
    'code' in error &&
    typeof error.code === 'string'

const failureOf = async (
    path: string,
    response: Response,
): Promise<FixtureNodeFailure> => {
    const body = (await response.json().catch(() => null)) as Nullable<{
        code?: string
    }>

    return Object.assign(
        new Error(`fixturehex node: ${path} answered ${response.status}`),
        {
            status: response.status,
            code: body?.code ?? `http-${response.status}`,
        },
    )
}

/** POSTs when there is a body. Throws {@link FixtureNodeFailure} on any non-2xx. */
export const requestFixtureNode = async <T>(
    path: string,
    init?: { body?: unknown; signal?: AbortSignal },
): Promise<T> => {
    const deadline = AbortSignal.timeout(DEADLINE_MS)
    const hasBody = init?.body !== undefined
    // Another host's client: specs stub it with msw or `fetch` itself.
    // oxlint-disable-next-line no-restricted-globals
    const response = await fetch(`${FIXTURE_NODE_URL}${path}`, {
        method: hasBody ? 'POST' : 'GET',
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(init.body) : undefined,
        signal: init?.signal
            ? AbortSignal.any([init.signal, deadline])
            : deadline,
    })
    if (!response.ok) throw await failureOf(path, response)

    return (await response.json()) as T
}

/** Undefined where the node answers 404: it doesn't exist. */
export const findOnFixtureNode = async <T>(
    path: string,
    init?: { signal?: AbortSignal },
): Promise<Optional<T>> => {
    try {
        return await requestFixtureNode<T>(path, init)
    } catch (error) {
        if (isFixtureNodeFailure(error) && error.status === 404) {
            return undefined
        }
        throw error
    }
}

export const requestFixtureGenesis = async (
    nodeUrl: string,
    token?: string,
): Promise<FixtureNodeGenesis> => {
    // A node the user names, outside the app's HTTP client.
    // oxlint-disable-next-line no-restricted-globals
    const response = await fetch(`${nodeUrl}/genesis`, {
        headers: token ? { authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(DEADLINE_MS),
    })
    if (!response.ok) throw await failureOf('/genesis', response)

    const genesis = (await response.json()) as Partial<FixtureNodeGenesis>
    if (!genesis.genesisHash || !genesis.genesisId) {
        throw new Error('The node names no genesis hash')
    }
    return genesis as FixtureNodeGenesis
}
