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

import type { AnalyticsService } from '@perawallet/wallet-extension-platform'
import { config } from '@perawallet/wallet-core-config'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

const MEASUREMENT_PROTOCOL_URL = 'https://www.google-analytics.com/mp/collect'
const ANALYTICS_SEND_TIMEOUT_MS = 10_000

// Not the device installation id: that one survives a wipe, and analytics must
// not link the wallet before a wipe to the one after it.
export const ANALYTICS_CLIENT_ID_STORAGE_KEY = 'analytics:client-id'
export const ANALYTICS_SESSION_STORAGE_KEY = 'analytics:session'

const SESSION_TIMEOUT_MS = 30 * 60 * 1000
// GA4 counts a user as active only when an event carries some engagement time.
const ENGAGEMENT_TIME_MS = 100

// Holds the client id so a session written back by a page that was sending
// during a withdrawal is never paired with the next id.
type AnalyticsSession = { id: string; clientId: string; lastEventAt: number }

const createClientId = async (): Promise<void> => {
    const stored = await chrome.storage.local.get(
        ANALYTICS_CLIENT_ID_STORAGE_KEY,
    )
    if (typeof stored[ANALYTICS_CLIENT_ID_STORAGE_KEY] === 'string') return
    await chrome.storage.local.set({
        [ANALYTICS_CLIENT_ID_STORAGE_KEY]: crypto.randomUUID(),
    })
}

const forgetIdentity = async (): Promise<void> => {
    await Promise.allSettled([
        chrome.storage.local.remove(ANALYTICS_CLIENT_ID_STORAGE_KEY),
        chrome.storage.session.remove(ANALYTICS_SESSION_STORAGE_KEY),
    ])
}

const readClientId = async (): Promise<Nullable<string>> => {
    const stored = await chrome.storage.local.get(
        ANALYTICS_CLIENT_ID_STORAGE_KEY,
    )
    const clientId = stored[ANALYTICS_CLIENT_ID_STORAGE_KEY]
    return typeof clientId === 'string' ? clientId : null
}

const touchSession = async (clientId: string): Promise<string> => {
    const stored = await chrome.storage.session.get(
        ANALYTICS_SESSION_STORAGE_KEY,
    )
    const session = stored[
        ANALYTICS_SESSION_STORAGE_KEY
    ] as Optional<AnalyticsSession>
    const now = Date.now()
    const id =
        session?.clientId === clientId &&
        now - session.lastEventAt <= SESSION_TIMEOUT_MS
            ? session.id
            : String(now)
    await chrome.storage.session.set({
        [ANALYTICS_SESSION_STORAGE_KEY]: { id, clientId, lastEventAt: now },
    })
    return id
}

/**
 * Sends events via GA4's Measurement Protocol (a plain HTTPS POST) instead of
 * the Firebase Analytics / gtag.js SDK: gtag.js dynamically injects a
 * <script> from googletagmanager.com, which is remote code execution and
 * violates Chrome's Manifest V3 Web Store policy. Measurement Protocol lands
 * in the same GA4 property mobile's Firebase Analytics SDK reports to.
 */
export class ChromeAnalyticsService implements AnalyticsService {
    // Null until the first answer, so a page that starts without consent also
    // finishes a removal an earlier page was closed in the middle of.
    private isCollectionEnabled: Nullable<boolean> = null
    // Keeps creating, reading and forgetting the id in the order they were asked.
    private queue: Promise<void> = Promise.resolve()

    initializeAnalytics(): void {}

    logEvent(key: string, payload?: Record<string, unknown>): void {
        if (
            !this.isCollectionEnabled ||
            !config.firebaseMeasurementId ||
            !config.gaMeasurementApiSecret
        ) {
            return
        }
        this.enqueue(() => this.send(key, payload))
    }

    setCollectionEnabled(isEnabled: boolean): void {
        if (this.isCollectionEnabled === isEnabled) return
        this.isCollectionEnabled = isEnabled
        this.enqueue(isEnabled ? createClientId : forgetIdentity)
    }

    // Best effort: analytics must never surface an error to the caller.
    private enqueue(task: () => Promise<void>): void {
        this.queue = this.queue.then(task).catch(() => {})
    }

    private async send(
        key: string,
        payload?: Record<string, unknown>,
    ): Promise<void> {
        // Missing once any open page has withdrawn consent, so it is never
        // created here.
        const clientId = await readClientId()
        if (clientId === null || !this.isCollectionEnabled) return
        const sessionId = await touchSession(clientId)
        if (!this.isCollectionEnabled || (await readClientId()) !== clientId) {
            return
        }

        const url = `${MEASUREMENT_PROTOCOL_URL}?measurement_id=${config.firebaseMeasurementId}&api_secret=${config.gaMeasurementApiSecret}`

        // `screen_view` is only allowed for app streams; this is a web stream.
        const name = key === 'screen_view' ? 'page_view' : key

        // Not awaited: a slow request must not hold up the events behind it.
        // oxlint-disable-next-line no-restricted-globals -- GA4's Measurement Protocol is a third-party host, and the extension has no analytics client
        void fetch(url, {
            method: 'POST',
            // An approval window closes right after its last event.
            keepalive: true,
            body: JSON.stringify({
                client_id: clientId,
                events: [
                    {
                        name,
                        params: {
                            ...payload,
                            session_id: sessionId,
                            engagement_time_msec: ENGAGEMENT_TIME_MS,
                        },
                    },
                ],
            }),
            signal: AbortSignal.timeout(ANALYTICS_SEND_TIMEOUT_MS),
        }).catch(() => {})
    }
}
