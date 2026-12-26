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

import type {
    ChainScope,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import type { PeraService } from '@perawallet/wallet-core-config'

/**
 * What a request does when the device secret exists but cannot be read:
 * `required` fails, `ifReadable` goes out without the header.
 */
export type DeviceSecretMode = 'required' | 'ifReadable'

/** The header text itself, for a request that outlives the stored secret. */
export type DeviceSecretText = { text: string }

/**
 * A chain's data names its scope, which resolves to the deployment holding
 * that chain's data; a chain-agnostic Pera request (integrity, banners,
 * notifications, fiat rates) names the deployment. The backup host is global,
 * so a backup request names neither.
 */
type RequestTarget =
    | {
          backend: 'pera'
          scope: ChainScope
          deployment?: undefined
          deviceSecret?: DeviceSecretMode | DeviceSecretText
      }
    | {
          backend: 'pera'
          deployment: WalletMode
          scope?: undefined
          deviceSecret?: DeviceSecretMode | DeviceSecretText
      }
    | {
          backend: 'backup'
          scope?: undefined
          deployment?: undefined
          deviceSecret?: undefined
      }

export type RequestConfiguration<TData = unknown> = RequestTarget & {
    /**
     * The Pera service this request needs. Read only for `backend: 'pera'`
     * with a scope target: a service the scope's configuration does
     * not list is refused before a socket opens. Without it, the request only
     * needs the scope to have a Pera deployment.
     */
    service?: PeraService
    url?: string
    method: 'GET' | 'PUT' | 'PATCH' | 'POST' | 'DELETE'
    params?: object
    data?: TData | FormData
    /** Raw JSON string body — bypasses JSON.stringify to preserve large integer precision. */
    body?: string
    responseType?:
        | 'arraybuffer'
        | 'blob'
        | 'document'
        | 'json'
        | 'text'
        | 'stream'
    signal?: AbortSignal
    headers?: HeadersInit
    /** Per-attempt timeout in ms. Overrides ky's 10s default; `false` disables it. */
    timeout?: number | false
    /**
     * Per-request retry overrides, deep-merged into the client's retry config
     * (ky merges nested options rather than replacing them), so omitted keys
     * keep the client's values.
     *
     * The key use is `methods`: ky's default retry method list excludes POST,
     * so a POST is never retried no matter how the failure classifies. Opt an
     * idempotent POST in with `{ methods: ['post'] }`.
     */
    retry?: RequestRetryOverrides
    /**
     * Picks out the refusals the caller handles itself, which are logged at
     * info instead of reported. Called with the raw HTTP error, before it is
     * normalized; a check that throws counts as no.
     */
    isExpectedFailure?: (error: unknown) => boolean
    /**
     * Backend `code`s on a 4xx that the caller turns into a user outcome.
     * Such a refusal is logged at info and thrown as an `expected`
     * `PeraNetworkError`, so it leaves a breadcrumb instead of a non-fatal.
     */
    expectedErrorCodes?: readonly string[]
}

/**
 * Structural subset of ky's `RetryOptions` — kept local so the model layer
 * doesn't depend on the HTTP client.
 */
export type RequestRetryOverrides = {
    limit?: number
    /** Lowercase HTTP methods, e.g. `['post']`. */
    methods?: string[]
    statusCodes?: number[]
    /**
     * `true` forces a retry and bypasses every built-in check; `undefined`
     * falls through to ky's default handling (timeout, then `statusCodes`);
     * `false` refuses outright. Return `undefined` rather than `false` to add
     * a retry reason without discarding the defaults.
     */
    shouldRetry?: (state: {
        error: Error
        retryCount: number
    }) => boolean | undefined | Promise<boolean | undefined>
}

export type ResponseConfiguration<TData = unknown> = {
    data: TData
    status: number
    statusText: string
    headers?: Headers
}

export type ResponseErrorConfiguration<TError = unknown> = TError
