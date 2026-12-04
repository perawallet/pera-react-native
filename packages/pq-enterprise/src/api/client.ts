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

import { AppError, ErrorCategory } from '@perawallet/wallet-core-shared'

/** A non-2xx answer; `code` is the contract's Problem code, such as `action_signature_invalid`. */
export class PqeApiError extends AppError {
    readonly status: number
    readonly code?: string

    constructor(status: number, code?: string, detail?: string) {
        super(detail ?? code ?? `PQ Enterprise answered ${status}`, {
            category: ErrorCategory.NETWORK,
        })
        this.name = 'PqeApiError'
        this.status = status
        this.code = code
    }
}

// Signing a submit waits on the enclave and the chain build; reads answer well inside this.
const REQUEST_TIMEOUT_MS = 30_000

export type PqeRequest = {
    apiUrl: string
    path: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    token?: string
    /** Already serialized: a signed request's action is bound to these exact bytes. */
    body?: string
    action?: string
}

export const pqeFetch = async <T>({
    apiUrl,
    path,
    method = 'GET',
    token,
    body,
    action,
}: PqeRequest): Promise<T> => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (token) headers.Authorization = `Bearer ${token}`
    if (action) headers['Fractal-Action'] = action

    // oxlint-disable-next-line no-restricted-globals -- the client of a customer's own PQ Enterprise host, not a Pera API
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    const text = await response.text()
    const json = text ? (JSON.parse(text) as unknown) : undefined
    if (!response.ok) {
        const problem = (json ?? {}) as { code?: string; detail?: string }
        throw new PqeApiError(response.status, problem.code, problem.detail)
    }
    return json as T
}
