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

import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    ADULT_AGE,
    RemoteConfigKeys,
    type AgeGateResult,
} from '@perawallet/wallet-extension-platform'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { AgeGateStatus } from './models'
import { useAgeGateStore } from './store'

export type ResolveAgeGateResult =
    | { kind: 'resolved'; status: AgeGateStatus }
    | { kind: 'needs-declaration' }
    | { kind: 'deferred' }

/**
 * Up to this age an unanswered platform request is shared by new checks. Keep
 * it below the app's stall limit, or retrying a hung check only rejoins it.
 */
export const SHARED_AGE_REQUEST_MAX_AGE_MS = 10_000

type AgeRequest = {
    promise: Promise<AgeGateResult>
    startedAt: number
    order: number
}

let openRequest: Nullable<AgeRequest> = null
// Requests and declarations draw from one counter, to tell which came later.
let lastOrder = 0
let decidedOrder = 0

const requestAgeRange = (): AgeRequest => {
    if (
        openRequest &&
        Date.now() - openRequest.startedAt < SHARED_AGE_REQUEST_MAX_AGE_MS
    ) {
        return openRequest
    }

    const request: AgeRequest = {
        promise: getProvider().ageGate.requestAgeRange(ADULT_AGE),
        startedAt: Date.now(),
        order: ++lastOrder,
    }
    openRequest = request
    const close = () => {
        if (openRequest === request) openRequest = null
    }
    request.promise.then(close, close)
    return request
}

export const resolveAgeGate = async (
    options: { force?: boolean } = {},
): Promise<ResolveAgeGateResult> => {
    const { remoteConfig } = getProvider()

    const cached = useAgeGateStore.getState().status
    if (!options.force && (cached === 'adult' || cached === 'minor')) {
        return { kind: 'resolved', status: cached }
    }

    const { promise, order } = requestAgeRange()
    const result = await promise
    if (order < decidedOrder) {
        const status = useAgeGateStore.getState().status ?? 'unknown'
        return { kind: 'resolved', status }
    }

    if (result.status === 'adult' || result.status === 'minor') {
        decidedOrder = order
        useAgeGateStore.getState().setDecision(result.status, 'platform')
        return { kind: 'resolved', status: result.status }
    }

    // Both fallbacks below end in a stored decision, after which the platform
    // check no longer runs on its own.
    if (result.isDeferred) {
        return { kind: 'deferred' }
    }

    // Platform signal unavailable. In platform-strict jurisdictions we do NOT
    // accept self-attestation — treat as minor. Otherwise fall back to self-declare.
    const forcePlatform = remoteConfig.getBooleanValue(
        RemoteConfigKeys.force_platform_age_gate,
        false,
    )
    if (forcePlatform) {
        decidedOrder = order
        useAgeGateStore.getState().setDecision('minor', 'platform')
        return { kind: 'resolved', status: 'minor' }
    }

    return { kind: 'needs-declaration' }
}

export const applyDeclaration = (isAdult: boolean): AgeGateStatus => {
    const status: AgeGateStatus = isAdult ? 'adult' : 'minor'
    decidedOrder = ++lastOrder
    useAgeGateStore.getState().setDecision(status, 'self-declared')
    return status
}
