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

import { drizzle } from 'drizzle-orm/sqlite-proxy'
import {
    createDrizzleProxyCallback,
    type Database,
    type DatabaseDriver,
    type DatabaseService,
} from '@perawallet/wallet-extension-platform'
import {
    AppError,
    ErrorCategory,
    toError,
    withTimeout as withSharedTimeout,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    DB_CONTROL_SCOPE,
    DB_SCOPE,
    decodeWireValues,
    encodeWireValues,
    type DbDeleteMessage,
    type DbExecMessage,
    type DbExecResponse,
    type DbMethod,
    type DbPingResponse,
} from '../database/protocol'
import { getActiveDatabaseHost } from '../database/host'

const EXEC_TIMEOUT_MS = 10_000
const READY_POLL_INTERVAL_MS = 250
// Between asks. Offscreen creation is idempotent, so re-asking is cheap; this
// only avoids hammering the service worker every poll tick.
const ENSURE_OFFSCREEN_RETRY_MS = 3000

// No WHERE: a resend arrives seconds later and would also take the rows that
// another page wrote in between, such as a new wallet's.
const WHOLE_TABLE_DELETE = /^\s*delete\s+from\s+("[^"]+"|`[^`]+`|\w+)\s*;?\s*$/i

const READY_WAIT_TIMEOUT_MS = 15_000
// Longer than the poll interval: a host busy with a statement answers late.
const PING_TIMEOUT_MS = 2000

type ChromeDatabaseServiceOptions = {
    execTimeoutMs?: number
    readyPollIntervalMs?: number
    readyWaitTimeoutMs?: number
    ensureOffscreenRetryMs?: number
}

const withTimeout = <T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string,
): Promise<T> =>
    withSharedTimeout(
        promise,
        timeoutMs,
        label,
        operation => new Error(`${operation} timed out`),
    )

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

class ChromeDatabaseDriver implements DatabaseDriver {
    constructor(readonly driver: unknown) {}
}

/**
 * A definitive host-side answer: the SQL itself failed (bad statement,
 * missing table, constraint violation, ...). Distinct from every other throw
 * in execOnce, which are all transport-level (no response / timeout /
 * not-ready) — see the retry-scoping comment on `exec()`.
 */
class DbExecFailedError extends AppError {
    constructor(message: string) {
        super(message, { category: ErrorCategory.STORAGE })
        this.name = 'DbExecFailedError'
    }
}

// The cause is spelled out in the message because crash reports carry only that.
class DatabaseHostUnavailableError extends AppError {
    constructor(cause: Nullable<Error>) {
        super(
            'Offscreen database host unavailable: ' +
                (cause
                    ? `creating the offscreen document failed (${cause.message}).`
                    : 'the offscreen document never reported ready.'),
            { category: ErrorCategory.STORAGE },
            cause ?? undefined,
        )
        this.name = 'DatabaseHostUnavailableError'
    }
}

/**
 * Drizzle sqlite-proxy driver over chrome.runtime messaging. The offscreen
 * document owns sqlite-wasm on OPFS (single writer by construction — OPFS
 * sync access handles are exclusive); every other context proxies through
 * this service. In the offscreen document itself, the active DatabaseHost
 * short-circuits messaging and executes locally.
 *
 * Error posture (per the design spec): exec has a timeout with ONE retry
 * after asking the service worker to (re)create the offscreen document, except
 * for a delete of a whole table.
 */
export class ChromeDatabaseService implements DatabaseService {
    private readonly execTimeoutMs: number
    private readonly readyPollIntervalMs: number
    private readonly readyWaitTimeoutMs: number
    private readonly ensureOffscreenRetryMs: number

    constructor(options: ChromeDatabaseServiceOptions = {}) {
        this.execTimeoutMs = options.execTimeoutMs ?? EXEC_TIMEOUT_MS
        this.readyPollIntervalMs =
            options.readyPollIntervalMs ?? READY_POLL_INTERVAL_MS
        this.readyWaitTimeoutMs =
            options.readyWaitTimeoutMs ?? READY_WAIT_TIMEOUT_MS
        this.ensureOffscreenRetryMs =
            options.ensureOffscreenRetryMs ?? ENSURE_OFFSCREEN_RETRY_MS
    }

    async open(name: string): Promise<DatabaseDriver> {
        await this.ensureHostAvailable()
        return new ChromeDatabaseDriver(`offscreen-proxy:${name}`)
    }

    async getDatabase(name: string): Promise<Database> {
        const host = getActiveDatabaseHost()
        if (host) {
            // We ARE the offscreen document: execute against the worker
            // directly (the host is also who runs migrations, before ready).
            return drizzle(
                createDrizzleProxyCallback((sql, params, method) =>
                    host.execLocal(name, sql, params, method),
                ),
            )
        }
        await this.ensureHostAvailable()
        return drizzle(
            createDrizzleProxyCallback((sql, params, method) =>
                this.exec(name, sql, params, method),
            ),
        )
    }

    async close(_name: string): Promise<void> {
        // The offscreen document owns the connection lifecycle; proxied
        // contexts have nothing to close.
    }

    async delete(name: string): Promise<void> {
        const message: DbDeleteMessage = {
            scope: DB_SCOPE,
            kind: 'delete',
            name,
        }
        const response = (await withTimeout(
            chrome.runtime.sendMessage(message),
            this.execTimeoutMs,
            'db delete',
        )) as DbExecResponse
        if (!response?.ok) {
            throw new Error(
                `Failed to delete database "${name}": ${response?.error ?? 'no response'}`,
            )
        }
    }

    private async exec(
        name: string,
        sql: string,
        params: unknown[],
        method: DbMethod,
    ): Promise<unknown[][]> {
        try {
            return await this.execOnce(name, sql, params, method)
        } catch (error) {
            // Transport-level failures only. A definitive SQL error will fail
            // identically on retry, so retrying just doubles latency.
            //
            // A timeout is ambiguous — the write may already have landed
            // host-side — but every schema here upserts idempotently, so
            // repeating one of those is safe.
            if (error instanceof DbExecFailedError) throw error
            await this.ensureHostAvailable()
            // After the line above, so later statements still find a host.
            if (WHOLE_TABLE_DELETE.test(sql)) throw error
            return this.execOnce(name, sql, params, method)
        }
    }

    private async execOnce(
        name: string,
        sql: string,
        params: unknown[],
        method: DbMethod,
    ): Promise<unknown[][]> {
        const message: DbExecMessage = {
            scope: DB_SCOPE,
            kind: 'exec',
            name,
            sql,
            params: encodeWireValues(params),
            method,
        }
        const response = (await withTimeout(
            chrome.runtime.sendMessage(message),
            this.execTimeoutMs,
            'db exec',
        )) as Optional<DbExecResponse>
        if (!response) throw new Error('db exec got no response')
        if (!response.ok) {
            const message = `db exec failed (${response.code}): ${response.error}`
            // 'not-ready' is transport-shaped (host mid-boot/recreation) and
            // stays a plain Error so exec()'s retry still applies; only
            // 'exec-failed' (a definitive SQL error) is tagged to skip it.
            if (response.code === 'exec-failed') {
                throw new DbExecFailedError(message)
            }
            throw new Error(message)
        }
        return response.rows.map(row => decodeWireValues(row))
    }

    private async ensureHostAvailable(): Promise<void> {
        const deadline = Date.now() + this.readyWaitTimeoutMs
        // Re-ask periodically rather than once per call. A document created on
        // the first ask can still die part-way through the wait (a db-worker
        // failure makes it self-close), and a single ask meant the remaining
        // seconds of polling were spent waiting for something nothing would
        // ever recreate.
        let nextAskAt = 0
        let creationError: Nullable<Error> = null
        while (Date.now() < deadline) {
            try {
                // Timeout-wrapped like exec/delete: a listener that accepts
                // the message (keeping the port alive) but never calls
                // sendResponse — e.g. a host stuck mid-init — must not stall
                // this poll iteration past the deadline.
                const pong = (await withTimeout(
                    chrome.runtime.sendMessage({
                        scope: DB_SCOPE,
                        kind: 'ping',
                    }),
                    Math.min(PING_TIMEOUT_MS, deadline - Date.now()),
                    'db ping',
                )) as Optional<DbPingResponse>
                if (pong?.ok && pong.ready) return
            } catch {
                // No receiver yet, or the ping above timed out — keep
                // polling until the overall deadline.
            }
            if (Date.now() >= nextAskAt) {
                nextAskAt = Date.now() + this.ensureOffscreenRetryMs
                try {
                    // Concurrent callers (e.g. several UI contexts booting at
                    // once) may each reach this branch and send
                    // ensure-offscreen independently. That's fine only
                    // because offscreen-document creation is assumed
                    // idempotent (T5): the service worker's
                    // chrome.offscreen.createDocument call is a no-op/safe
                    // if a document already exists or is being created.
                    const answer = (await chrome.runtime.sendMessage({
                        scope: DB_CONTROL_SCOPE,
                        kind: 'ensure-offscreen',
                    })) as Optional<{ ok: boolean; error?: string }>
                    creationError =
                        answer?.ok === false
                            ? new Error(answer.error ?? 'no reason given')
                            : null
                } catch (error) {
                    creationError = toError(error)
                    // SW asleep mid-restart: retry on the very next iteration
                    // rather than waiting out the backoff — sendMessage itself
                    // wakes the SW, so the next attempt usually lands.
                    nextAskAt = 0
                }
            }
            await sleep(this.readyPollIntervalMs)
        }
        throw new DatabaseHostUnavailableError(creationError)
    }
}
