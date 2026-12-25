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

import { z } from 'zod'
import type { Nullable } from '@perawallet/wallet-core-shared'

// Mirrored by WatchState.swift and WatchState.kt. Bump only for a breaking shape
// change: every field after `version` is optional there, so additions are safe.
export const WATCH_STATE_VERSION = 1

export const watchRequestSchema = z.object({
    /** `multisig:<signRequestId>` or `dapp:<signRequest.id>`. */
    id: z.string(),
    source: z.enum(['multisig', 'dapp']),
    /** Unix ms. */
    createdAt: z.number(),
    title: z.string(),
    accountName: z.string().nullable(),
    dappName: z.string().nullable(),
    /** Matches a multisig push's account_address; never rendered. */
    sharedAccountAddress: z.string().nullable(),
    /** Ready to show, e.g. `12.5 USDC`. */
    amount: z.string().nullable(),
    /** Null means the watch can't approve it: "Review on your phone". */
    approval: z
        .object({
            /** What the phone re-derives and compares before it signs. */
            digest: z.string(),
            fromName: z.string(),
            /** Shortened. */
            fromAddress: z.string(),
            toName: z.string().nullable(),
            /** Shortened. */
            toAddress: z.string(),
            fee: z.string(),
        })
        .nullable(),
})

const watchChangeSchema = z.object({
    /** Signed amount in the preferred currency. */
    formatted: z.string(),
    /** Unsigned, e.g. `5.00%`; `isPositive` carries the direction. */
    percent: z.string(),
    isPositive: z.boolean(),
})

export const watchStateSchema = z.object({
    version: z.literal(WATCH_STATE_VERSION),
    /** When the prices behind the figures were synced, Unix ms; 0 when unknown. */
    updatedAt: z.number(),
    locale: z.string(),
    network: z.object({ isMainnet: z.boolean(), label: z.string() }),
    isPrivacyMode: z.boolean(),
    // Ready-made labels: the app owns the wording, so the watch only lays them out.
    strings: z.record(z.string(), z.string()),
    requests: z.array(watchRequestSchema),
    // An empty list then means "not known", never "all caught up".
    isRequestsIncomplete: z.boolean(),
    // Null in privacy mode, and without accounts.
    portfolio: z
        .object({
            /** Preferred currency; null where no rate is known. */
            total: z.string().nullable(),
            totalAlgo: z.string().nullable(),
            change: watchChangeSchema.nullable(),
            accounts: z.array(
                z.object({
                    name: z.string(),
                    /** The app's account-kind glyph id; the watch shows a neutral icon for one it lacks. */
                    glyph: z.string().nullable(),
                    value: z.string().nullable(),
                    /** The account's holdings in ALGO; null when unknown. */
                    totalAlgo: z.string().nullable(),
                    change: watchChangeSchema.nullable(),
                }),
            ),
        })
        .nullable(),
    // Empty in privacy mode: a QR code is the one place an address leaves the phone.
    receive: z.array(
        z.object({
            /** Names the QR file the phone sends for this address. */
            qrKey: z.string(),
            /** Drawn by the watch; see qr.ts. */
            qr: z.object({ size: z.number(), modules: z.string() }),
            name: z.string(),
            shortAddress: z.string(),
        }),
    ),
    // Null in privacy mode, without accounts, and when they could not be read.
    favorites: z
        .array(
            z.object({
                /** Decimal string; can exceed 2^53. */
                assetId: z.string(),
                name: z.string(),
                unitName: z.string(),
                price: z.string().nullable(),
                isPriceAlertEnabled: z.boolean(),
                canToggleAlert: z.boolean(),
            }),
        )
        .nullable(),
})

export type WatchState = z.infer<typeof watchStateSchema>

export type WatchRequestSummary = z.infer<typeof watchRequestSchema>

export const watchActionSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('approve'),
        /** A {@link WatchRequestSummary} id. */
        requestId: z.string(),
        /** The approval digest the watch showed. */
        digest: z.string(),
    }),
    z.object({ type: z.literal('reject'), requestId: z.string() }),
    z.object({
        type: z.literal('setPriceAlert'),
        assetId: z.string(),
        isEnabled: z.boolean(),
    }),
    z.object({ type: z.literal('refresh') }),
])

export type WatchAction = z.infer<typeof watchActionSchema>

/** Null for anything that isn't JSON of a {@link WatchAction}. */
export const parseWatchAction = (body: string): Nullable<WatchAction> => {
    try {
        const parsed = watchActionSchema.safeParse(JSON.parse(body))
        return parsed.success ? parsed.data : null
    } catch {
        return null
    }
}

/** Splits a {@link WatchRequestSummary} id; null for any other shape. */
export const watchRequestRefOf = (
    requestId: string,
): Nullable<{ source: WatchRequestSummary['source']; id: string }> => {
    const separator = requestId.indexOf(':')
    const source = requestId.slice(0, separator)
    const id = requestId.slice(separator + 1)
    if (separator < 0 || id.length === 0) return null
    // This id goes into a request path.
    if (source === 'multisig' && !/^[\w-]+$/.test(id)) return null
    return source === 'multisig' || source === 'dapp' ? { source, id } : null
}

export type WatchOutcome =
    | 'done'
    | 'rejected'
    | 'failed'
    | 'changed'
    | 'openPhone'

export const encodeWatchReply = (outcome: WatchOutcome): string =>
    JSON.stringify({ outcome })
