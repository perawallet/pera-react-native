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

import { AppError } from './base'
import type { Optional } from '../utils/types'

/**
 * React Native's fetch rejects with a plain `Error` whose message is the only
 * signal that the device is offline — ky's runtime heuristics all require a
 * `TypeError`, so they never fire here — and on Android it appends the Java
 * cause after a `fetch failed:` prefix rather than using one of the exact
 * messages ky matches.
 *
 * Matching on text is unpleasant and is confined to this one list, but the cost
 * of not doing it is high: an offline request classifies as `unknown`, which is
 * non-retryable and shows the user a generic error instead of "no connection".
 */
const RAW_NETWORK_ERROR_FRAGMENTS = [
    'fetch failed', // RN Android — prefix, Java cause appended
    'network request failed', // RN iOS
    'unable to resolve host', // Android DNS
    'unknownhostexception',
]

// A browser's fetch rejects with a `TypeError` that ky only recognises when it
// made the request itself. Matched exactly: "Load failed" is too generic for a
// substring match.
const BROWSER_FETCH_ERROR_MESSAGES = [
    'Failed to fetch', // Chrome
    'NetworkError when attempting to fetch resource.', // Firefox
    'Load failed', // Safari 17+
    'The Internet connection appears to be offline.', // Safari 16
]

// Chrome appends the host: "Failed to fetch (example.com)". A prefix check
// rather than a regex: the message is untrusted and `/ \(.*\)$/` is quadratic.
const isBrowserFetchErrorMessage = (message: string): boolean =>
    BROWSER_FETCH_ERROR_MESSAGES.some(
        known =>
            message === known ||
            (message.startsWith(`${known} (`) && message.endsWith(')')),
    )

export const isRawPlatformNetworkError = (error: unknown): boolean => {
    if (!(error instanceof Error) || typeof error.message !== 'string') {
        return false
    }
    if (
        error instanceof TypeError &&
        isBrowserFetchErrorMessage(error.message)
    ) {
        return true
    }
    const message = error.message.toLowerCase()
    return RAW_NETWORK_ERROR_FRAGMENTS.some(fragment =>
        message.includes(fragment),
    )
}

// `AbortSignal.timeout()` rejects with a DOMException named 'TimeoutError',
// which is not ky's TimeoutError class, so ky's brand-check guards miss every
// algod and indexer timeout. `ScopeChangedError` is the user switching a
// chain's network mid-request; chain-contract depends on nothing, so it can't
// be an AppError.
const EXPECTED_ERROR_NAMES = new Set([
    'TimeoutError',
    'AbortError',
    'ScopeChangedError',
])

const readStatus = (error: unknown): number | undefined => {
    if (typeof error !== 'object' || error === null) return undefined
    const response = (error as { response?: unknown }).response
    if (typeof response !== 'object' || response === null) return undefined
    const status = (response as { status?: unknown }).status
    return typeof status === 'number' ? status : undefined
}

const MAX_STATUS_DEPTH = 8

const readOwnStatus = (error: unknown): Optional<number> => {
    if (typeof error !== 'object' || error === null) return undefined
    const status = (error as { status?: unknown }).status
    return typeof status === 'number' ? status : undefined
}

// A domain error can wrap a transport error (`AppError` -> `PeraNetworkError`
// -> ky `HTTPError`), so the HTTP status is found by walking `originalError`
// rather than only reading the outermost error.
const readHttpStatus = (error: AppError): Optional<number> => {
    let current: unknown = error
    for (let depth = 0; depth < MAX_STATUS_DEPTH; depth++) {
        if (!(current instanceof AppError)) return readStatus(current)
        const status = readOwnStatus(current) ?? readStatus(current)
        if (status !== undefined) return status
        current = current.originalError
    }
    return undefined
}

// 5xx is an upstream outage and 429 is a throttling signal; both are
// retryable and neither is our defect. 4xx is deliberately excluded --
// that is where our own bad requests live.
const isThrottleOrUpstreamStatus = (status: Optional<number>): boolean =>
    status !== undefined && (status >= 500 || status === 429)

/**
 * True for failures caused by the environment, the OS or the user rather than
 * by our code — the ones that must not become Crashlytics non-fatals.
 *
 * Classification is driven by types we own (`ErrorMetadata.expected`), a
 * 429/5xx status on any error, and structural fallbacks for throwables that
 * never reach one of our classes. Deliberately never a free-form message
 * heuristic beyond {@link isRawPlatformNetworkError}: a message-matching
 * classifier can hide a real defect permanently with no visible failure mode.
 */
export const isExpectedError = (error: unknown): boolean => {
    if (error instanceof AppError) {
        return (
            error.metadata.expected === true ||
            isThrottleOrUpstreamStatus(readHttpStatus(error))
        )
    }

    // A native module can make `name` a throwing accessor, and this runs on
    // every error log — a throw here would cost the report it is classifying.
    try {
        if (
            error instanceof Error &&
            typeof error.name === 'string' &&
            EXPECTED_ERROR_NAMES.has(error.name)
        ) {
            return true
        }
    } catch {
        return false
    }

    if (isRawPlatformNetworkError(error)) return true

    return isThrottleOrUpstreamStatus(readStatus(error))
}
