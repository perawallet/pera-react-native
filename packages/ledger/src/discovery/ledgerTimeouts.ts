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

import type { HardwareWalletTransport } from '@perawallet/wallet-core-hardware-wallet'
import { withTimeout } from '@perawallet/wallet-core-shared'
import {
    LEDGER_CONFIRMATION_TIMEOUT_MS,
    LEDGER_CONNECTION_TIMEOUT_MS,
    LedgerDeviceNotFoundError,
    LedgerTimeoutError,
} from '@perawallet/wallet-extension-ledger-shared'

/**
 * Above the 5 s the BLE library waits before it cuts a link with a pending
 * exchange and drops it from its cache.
 */
export const LEDGER_DISCONNECT_TIMEOUT_MS = 6000

/**
 * Factory for the `rejectWith` callback of the shared `withTimeout` helper,
 * so Ledger call sites reject with a typed `LedgerTimeoutError` (mapped to
 * the dedicated "Request timed out" preset) rather than the generic `Error`
 * the shared utility would otherwise produce.
 *
 * A `LedgerConnectionError` for every timeout would be indistinguishable from
 * a genuine connection failure, so a stuck on-device confirmation (nothing
 * wrong with the connection, the user just hasn't confirmed/rejected yet) and
 * an actual failed connect would both surface the same generic "Connection
 * failed" screen with no way to tell which had happened.
 *
 * `operation` is a developer-facing label for the error message (logs /
 * debugging only) — deliberately not localized. User-facing copy is resolved
 * from the error's classified kind by the UI's `getLedgerErrorPreset`.
 */
export const ledgerTimeoutReason =
    (operation: string) =>
    (_op: string, ms: number): Error =>
        new LedgerTimeoutError(`${operation} (${ms}ms ceiling)`)

/**
 * A connect that never completes means nothing answered at that device id, so
 * it reports as "not found" rather than a timeout — matching the signing path's
 * `connectTimeoutReason`. Kinds classified `device_not_found` are
 * troubleshootable, so the user keeps the checklist; a bare `timeout` is not.
 */
const ledgerConnectTimeoutReason =
    (operation: string) =>
    (_op: string, ms: number): Error =>
        new LedgerDeviceNotFoundError(
            new Error(`${operation} (${ms}ms ceiling)`),
        )

/**
 * Bounds a transport connect/derive call by the connection ceiling. Per the
 * `withTimeout` contract the caller still owns any late-resolving transport
 * and must disconnect it.
 */
export const withLedgerConnectionTimeout = <T>(
    promise: Promise<T>,
    operation: string,
): Promise<T> =>
    withTimeout(
        promise,
        LEDGER_CONNECTION_TIMEOUT_MS,
        operation,
        ledgerConnectTimeoutReason(operation),
    )

/**
 * Bounds a call that waits for an on-device confirmation (address verify,
 * `getAddress` with display). The ceiling is deliberately generous — it must
 * never be shorter than a legitimate on-device review.
 */
export const withLedgerConfirmationTimeout = <T>(
    promise: Promise<T>,
    operation: string,
): Promise<T> =>
    withTimeout(
        promise,
        LEDGER_CONFIRMATION_TIMEOUT_MS,
        operation,
        ledgerTimeoutReason(operation),
    )

/**
 * Closes a transport and never rejects. Await it before offering a retry: over
 * BLE a reconnect before the close lands reuses the stalled link. The ceiling
 * covers web transports, whose close can wait for ever on a stalled exchange.
 */
export const closeLedgerTransport = (
    transport: Pick<HardwareWalletTransport, 'disconnect'>,
): Promise<void> =>
    withTimeout(
        transport.disconnect(),
        LEDGER_DISCONNECT_TIMEOUT_MS,
        'Disconnect Ledger',
    ).catch(() => undefined)
