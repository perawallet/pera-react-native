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
    BaseHTTPClient,
    BaseHTTPClientError,
    BaseHTTPClientResponse,
    TokenHeader,
} from 'algosdk'
import { toError, type Optional } from '@perawallet/wallet-core-shared'

/**
 * A query is an optional key-value object of query parameters. Mirrors
 * algosdk's internal `Query<string>` shape without importing the private type.
 */
type Query = Record<string, unknown> & { format?: string }

/**
 * Error thrown on a non-2xx response. Implements algosdk's `BaseHTTPClientError`
 * so algosdk's decoders and Pera's `toAlgodError` (`fromApiError`) can read
 * `.response.status` / `.response.body` exactly as they do for the SDK's own
 * client.
 *
 * Deliberately not an `AppError`: `resolveErrorCopy` short-circuits on AppError
 * metadata, which would skip the structural status and algod-body
 * classification every node rejection relies on for its copy.
 */
// oxlint-disable-next-line pera/typed-domain-errors -- implements algosdk's BaseHTTPClientError (see above)
class TimeoutHttpClientError extends Error implements BaseHTTPClientError {
    constructor(
        message: string,
        public response: BaseHTTPClientResponse,
    ) {
        super(message)
        this.name = 'TimeoutHttpClientError'
        this.response = response
    }
}

/**
 * A `BaseHTTPClient` that gives every algod/indexer request a bounded lifetime
 * via `AbortSignal.timeout(...)`, injected once at client construction so all
 * call sites inherit it with no per-call changes.
 *
 * The ceiling is chosen by HTTP method:
 * - `get` / `delete` → `readTimeoutMs` (reads: balances, polling, lookups)
 * - `post` → `submitTimeoutMs` (broadcast/simulate/compile get the longer window)
 *
 * URL resolution, header merging and response/error formatting deliberately
 * replicate algosdk's (non-public) `URLTokenBaseHTTPClient` so decoding stays
 * compatible. Unlike algokit's client, there is NO retry loop: bounded failure
 * is the goal (TanStack Query retries reads; the signing machine retries
 * transport).
 */
export class TimeoutHttpClient implements BaseHTTPClient {
    private readonly baseURL: URL
    private readonly tokenHeader: TokenHeader
    private readonly readTimeoutMs: number
    private readonly submitTimeoutMs: number

    constructor(
        tokenHeader: TokenHeader,
        baseServer: string,
        port: string | number | undefined,
        readTimeoutMs: number,
        submitTimeoutMs: number,
    ) {
        // Append a trailing slash so relative paths resolve against the full
        // base path rather than replacing its last segment.
        const fixedBaseServer = baseServer.endsWith('/')
            ? baseServer
            : `${baseServer}/`
        const baseServerURL = new URL(fixedBaseServer)
        if (typeof port !== 'undefined') {
            baseServerURL.port = port.toString()
        }

        if (baseServerURL.protocol.length === 0) {
            throw new Error(
                'Invalid base server URL, protocol must be defined.',
            )
        }

        this.baseURL = baseServerURL
        this.tokenHeader = tokenHeader
        this.readTimeoutMs = readTimeoutMs
        this.submitTimeoutMs = submitTimeoutMs
    }

    private getURL(relativePath: string, query?: Query): string {
        let fixedRelativePath: string
        if (relativePath.startsWith('./')) {
            fixedRelativePath = relativePath
        } else if (relativePath.startsWith('/')) {
            fixedRelativePath = `.${relativePath}`
        } else {
            fixedRelativePath = `./${relativePath}`
        }
        const address = new URL(fixedRelativePath, this.baseURL)
        if (query) {
            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined) {
                    address.searchParams.set(key, String(value))
                }
            }
        }
        return address.toString()
    }

    private static formatFetchResponseHeaders(
        headers: Headers,
    ): Record<string, string> {
        const headersObj: Record<string, string> = {}
        headers.forEach((value, key) => {
            headersObj[key] = value
        })
        return headersObj
    }

    /**
     * On React Native, `Response.arrayBuffer()` routes through the
     * Blob/FileReader polyfill whose per-char conversion is quadratic on
     * Hermes — a ~110KB indexer page blocks the JS thread for many seconds
     * and allocates over a gigabyte on device. `text()` is native and
     * linear, so known-textual bodies are read as text and re-encoded.
     *
     * The allowlist gates the *text* path, not the binary one: `text()`
     * UTF-8-mangles arbitrary bytes with no error, so a msgpack body behind a
     * proxy that rewrites the header (or a node answering
     * `application/x-msgpack`) must fall through to `arrayBuffer()` —
     * unknown content types are slow-but-correct, never fast-but-wrong.
     */
    private static async readRawBody(res: Response): Promise<Uint8Array> {
        const contentType = res.headers.get('content-type') ?? ''
        const isTextual =
            contentType.includes('application/json') ||
            contentType.includes('text/')
        if (!isTextual) {
            return new Uint8Array(await res.arrayBuffer())
        }
        const encoded = new TextEncoder().encode(await res.text())
        // Zero-copy re-wrap with the local realm's constructor: TextEncoder
        // can be foreign-realm (e.g. jsdom exposes Node's util implementation,
        // whose output fails `instanceof Uint8Array` against the page global).
        return new Uint8Array(
            encoded.buffer,
            encoded.byteOffset,
            encoded.byteLength,
        )
    }

    /**
     * The native body read rejects with bare OS text, which would otherwise
     * pass for a node reply that couldn't be parsed.
     */
    private static async readBody(res: Response): Promise<Uint8Array> {
        try {
            return await TimeoutHttpClient.readRawBody(res)
        } catch (cause) {
            throw new TypeError(
                `Network request failed: ${toError(cause).message}`,
                { cause },
            )
        }
    }

    private static async checkHttpError(res: Response): Promise<void> {
        if (res.ok) {
            return
        }

        // Outside the try: without its text, a 400 says nothing about whether
        // the node refused the transaction or already has it.
        const body = await TimeoutHttpClient.readBody(res)
        let bodyErrorMessage: Optional<string>

        try {
            const decoded: unknown = JSON.parse(new TextDecoder().decode(body))
            if (
                typeof decoded === 'object' &&
                decoded !== null &&
                'message' in decoded &&
                typeof (decoded as { message: unknown }).message === 'string'
            ) {
                bodyErrorMessage = (decoded as { message: string }).message
            }
        } catch {
            // Ignore any error while parsing the error response body.
        }

        let message = `Network request error. Received status ${res.status} (${res.statusText})`
        if (bodyErrorMessage) {
            message += `: ${bodyErrorMessage}`
        }

        throw new TimeoutHttpClientError(message, {
            body,
            status: res.status,
            headers: TimeoutHttpClient.formatFetchResponseHeaders(res.headers),
        })
    }

    private static async formatFetchResponse(
        res: Response,
    ): Promise<BaseHTTPClientResponse> {
        await TimeoutHttpClient.checkHttpError(res)
        return {
            body: await TimeoutHttpClient.readBody(res),
            status: res.status,
            headers: TimeoutHttpClient.formatFetchResponseHeaders(res.headers),
        }
    }

    private buildHeaders(
        requestHeaders?: Record<string, string>,
    ): Record<string, string> {
        return {
            ...this.tokenHeader,
            ...(requestHeaders ?? {}),
        }
    }

    /**
     * Bounds one request, body included, by the timeout and the caller's
     * signal, whichever fires first. A failure after either fires rethrows that
     * signal's reason: Expo's fetch rejects any cancelled request as a generic
     * `FetchError`, which would read as offline rather than `TimeoutError` or
     * the caller's `AbortError`.
     */
    private static async send(
        url: string,
        init: RequestInit,
        timeoutMs: number,
        caller: unknown,
    ): Promise<BaseHTTPClientResponse> {
        const timeout = AbortSignal.timeout(timeoutMs)
        const signal =
            caller instanceof AbortSignal
                ? AbortSignal.any([caller, timeout])
                : timeout
        // Rejecting before fetch also covers a runtime whose fetch ignores a
        // signal that is already aborted.
        if (signal.aborted) throw signal.reason
        try {
            // oxlint-disable-next-line no-restricted-globals -- this is the algod and indexer HTTP client itself
            const res = await fetch(url, { ...init, signal })
            return await TimeoutHttpClient.formatFetchResponse(res)
        } catch (error) {
            throw signal.aborted ? (signal.reason ?? error) : error
        }
    }

    async get(
        relativePath: string,
        query?: Query,
        requestHeaders?: Record<string, string>,
        customOptions?: Record<string, unknown>,
    ): Promise<BaseHTTPClientResponse> {
        return TimeoutHttpClient.send(
            this.getURL(relativePath, query),
            {
                ...(customOptions ?? {}),
                headers: this.buildHeaders(requestHeaders),
            },
            this.readTimeoutMs,
            customOptions?.signal,
        )
    }

    async post(
        relativePath: string,
        data: Uint8Array,
        query?: Query,
        requestHeaders?: Record<string, string>,
        customOptions?: Record<string, unknown>,
    ): Promise<BaseHTTPClientResponse> {
        return TimeoutHttpClient.send(
            this.getURL(relativePath, query),
            {
                ...(customOptions ?? {}),
                method: 'POST',
                body: data as BodyInit,
                headers: this.buildHeaders(requestHeaders),
            },
            this.submitTimeoutMs,
            customOptions?.signal,
        )
    }

    async delete(
        relativePath: string,
        data?: Uint8Array,
        query?: Query,
        requestHeaders?: Record<string, string>,
        customOptions?: Record<string, unknown>,
    ): Promise<BaseHTTPClientResponse> {
        return TimeoutHttpClient.send(
            this.getURL(relativePath, query),
            {
                ...(customOptions ?? {}),
                method: 'DELETE',
                body: data as Optional<BodyInit>,
                headers: this.buildHeaders(requestHeaders),
            },
            this.readTimeoutMs,
            customOptions?.signal,
        )
    }
}
