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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import { isChainId, type ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    answersCaller,
    type SigningStore,
    type SignRequest,
    type SignRequestTransport,
} from '../models'
import { isUnsignedTransaction } from '../models/guards'
import {
    isExternalCallbackSource,
    isInteractiveSource,
    type SourceType,
} from '../pipeline/types'
import {
    gateWritesOnHydration,
    guardedPersist,
    logger,
    generateOrderedUniqueId,
    registerStore,
    stringifyTypedJson,
    parseTypedJson,
    type Optional,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

type PartializedState = { pendingSignRequests: SignRequest[] }

// An external caller's request is never persisted: a restored copy couldn't answer that caller.
// Nor is a gift card payment: the in-app page waiting for it closes with the app.
const isPersistableSignRequest = (
    request: Pick<SignRequest, 'transport' | 'sourceType'>,
): boolean =>
    !answersCaller(request.transport) &&
    !isExternalCallbackSource(request.sourceType) &&
    request.sourceType !== 'gift-card'

/**
 * Re-validate a rehydrated sign-request before it is allowed back into the
 * signing actor lifecycle. Rehydrated state is attacker-/corruption-reachable
 * (sandboxed MMKV), so we drop anything that is malformed or that would resume
 * WITHOUT an interactive approval gate:
 *   - malformed shape (missing id/type/transport) → can't drive the machine
 *   - non-interactive sources (`'local'`/undefined) → would sign HEADLESSLY on
 *     a cold start, with no review sheet
 *   - external callers (`walletconnect`, `webview`, `injected`, `deeplink`) →
 *     the caller is outside the app, so a dApp's connection re-delivers what it
 *     still holds and a deeplink is re-scanned
 *   - `gift-card` → the in-app page that asked for it closed with the app
 * Interactive, persistable sources (e.g. `multisig-cosign`) are kept.
 */
export const isResumableRehydratedRequest = (
    value: unknown,
): value is SignRequest => {
    if (typeof value !== 'object' || value === null) return false
    const r = value as Record<string, unknown>
    if (typeof r.id !== 'string' || r.id.length === 0) return false
    if (typeof r.type !== 'string' || typeof r.transport !== 'string') {
        return false
    }
    if (!isChainId(r.chainId) && !isChainNeutralTransactionRequest(r)) {
        return false
    }
    return (
        isPersistableSignRequest({
            transport: r.transport as SignRequestTransport,
            sourceType: r.sourceType as Optional<SourceType>,
        }) && isInteractiveSource(r.sourceType as Optional<SourceType>)
    )
}

const isChainNeutralTransactionRequest = (
    request: Record<string, unknown>,
): boolean =>
    Array.isArray(request.txs) &&
    request.txs.length > 0 &&
    isUnsignedTransaction(request.txs[0])

const STORE_VERSION = 3

// Set by rehydrateSigningStore before it hydrates. Read from the store's own
// migrate rather than swapped in with setOptions, which would replace the
// guardedPersist wrapper that quarantines a failed migration.
let unstampedRequestChainId: Optional<ChainId>

// Requests persisted before v3 name the broadcaster transport by its old value.
// lanekeep-ignore-next-line pera/no-algorand-terms-in-chain-neutral-packages reason: the transport value pre-v3 requests were persisted with
const PRE_V3_NETWORK_TRANSPORT = 'algod'

const withRenamedTransport = (
    request: Record<string, unknown>,
): Record<string, unknown> =>
    request.transport === PRE_V3_NETWORK_TRANSPORT
        ? { ...request, transport: 'network' }
        : request

/**
 * Requests persisted before v2 carry no chain stamp. The caller names the
 * chain they belong to; without one they are dropped, since a request can't be
 * routed to adapters without its chain.
 */
export const migrateSigningState = (
    persistedState: unknown,
    unstampedRequestChainId?: ChainId,
): PartializedState => {
    const state = (persistedState ?? {}) as { pendingSignRequests?: unknown }
    const requests = Array.isArray(state.pendingSignRequests)
        ? (state.pendingSignRequests as Record<string, unknown>[])
        : []
    const pendingSignRequests = requests.flatMap(request => {
        if (typeof request !== 'object' || request === null) {
            return [request]
        }
        const renamed = withRenamedTransport(request)
        if ('chainId' in renamed || isChainNeutralTransactionRequest(renamed)) {
            return [renamed]
        }
        return unstampedRequestChainId === undefined
            ? []
            : [{ ...renamed, chainId: unstampedRequestChainId }]
    })
    return {
        pendingSignRequests: pendingSignRequests as unknown as SignRequest[],
    }
}

const STORE_NAME = 'signing-store'

const initialState = {
    pendingSignRequests: [] as SignRequest[],
}

/**
 * Ids of requests that came back from persisted storage on this launch. Only
 * these can be re-presentations of a group that may already be on chain, so
 * only these pay for the submission-ledger guard before an actor is created —
 * a request the user just initiated stays on the synchronous path.
 */
const restoredRequestIds = new Set<string>()

export const wasRestoredFromStorage = (id: string): boolean =>
    restoredRequestIds.has(id)

/** Read live, so a caller between renders sees a request added this tick. */
export const isSignRequestPending = (id: string): boolean =>
    useSigningStore.getState().pendingSignRequests.some(r => r.id === id)

export const useSigningStore: UseBoundStore<
    WithPersist<StoreApi<SigningStore>, unknown>
> = create<SigningStore>()(
    guardedPersist(
        (set, get) => ({
            ...initialState,
            addSignRequest: (request: SignRequest) => {
                const existing = get().pendingSignRequests ?? []
                const newRequest = {
                    ...request,
                    id: request.id ?? generateOrderedUniqueId(),
                }
                if (!existing.find(r => r.id === newRequest.id)) {
                    set({ pendingSignRequests: [...existing, newRequest] })
                    return true
                }
                return false
            },
            removeSignRequest: (request: SignRequest) => {
                const existing = get().pendingSignRequests ?? []
                const remaining = existing.filter(r => r.id !== request.id)

                if (remaining.length !== existing.length) {
                    set({ pendingSignRequests: remaining })
                }
                return remaining.length !== existing.length
            },
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            ...gateWritesOnHydration<SigningStore, PartializedState>(
                STORE_NAME,
                () => getProvider().keyValueStorage,
            ),
            // bigint and Map fields in sign requests (fees, signer overrides)
            // need the typed JSON round-trip, not plain JSON.
            serialize: value => stringifyTypedJson(value),
            deserialize: raw => parseTypedJson(raw),
            version: STORE_VERSION,
            // Hydrated by rehydrateSigningStore, which supplies the chain of
            // requests persisted before they were stamped.
            skipHydration: true,
            migrate: persistedState =>
                migrateSigningState(persistedState, unstampedRequestChainId),
            partialize: state => ({
                pendingSignRequests: state.pendingSignRequests.filter(
                    isPersistableSignRequest,
                ),
            }),
            // Re-validate every rehydrated request before it can enter the
            // signing actor lifecycle.
            onRehydrateStorage: () => (state, error) => {
                if (error) {
                    logger.error(
                        'Signing store hydration failed; the persisted state is left untouched',
                        { error },
                    )
                    return
                }
                if (state) {
                    state.pendingSignRequests = (
                        state.pendingSignRequests ?? []
                    ).filter(isResumableRehydratedRequest)
                    state.pendingSignRequests.forEach(request =>
                        restoredRequestIds.add(request.id),
                    )
                }
            },
        },
    ),
)

/** Call once at startup, before any sign request is added. */
export const rehydrateSigningStore = async (options: {
    unstampedRequestChainId: ChainId
}): Promise<void> => {
    unstampedRequestChainId = options.unstampedRequestChainId
    await useSigningStore.persist.rehydrate()
}

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useSigningStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useSigningStore.getState().resetState(),
})
