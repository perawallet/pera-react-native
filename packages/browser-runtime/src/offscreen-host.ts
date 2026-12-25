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

// Bounded so a caller's own pairing timeout always loses to a genuine give-up
// here, never to a still-running retry loop.
const ACK_BUDGET_MS = 8000
// Shorter than a fresh offscreen boot (document creation plus DB migrations),
// so a recreated host is caught on its first available tick.
const RETRY_DELAY_MS = 400

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

type SendToOffscreenHostParams<Ack> = {
    message: { scope: string }
    /** Runs before every attempt. */
    ensureHost: () => Promise<void>
    isAck: (response: unknown) => response is Ack
    /** Names the message in the error thrown when nothing answered. */
    description: string
    chromeLike?: typeof chrome
}

/**
 * An unanswered send retries within a bounded budget: the host is legitimately
 * absent while the offscreen document is recreated or booting, and it answers
 * synchronously with consumption, so no answer means the message was not handled.
 */
export const sendToOffscreenHost = async <Ack>({
    message,
    ensureHost,
    isAck,
    description,
    chromeLike = chrome,
}: SendToOffscreenHostParams<Ack>): Promise<Ack> => {
    const deadline = Date.now() + ACK_BUDGET_MS
    for (;;) {
        await ensureHost()
        let response: unknown
        try {
            response = await chromeLike.runtime.sendMessage(message)
        } catch {
            // "Receiving end does not exist" is the same transient no-host state as an unanswered send.
            response = undefined
        }
        if (isAck(response)) return response
        if (Date.now() + RETRY_DELAY_MS > deadline) {
            throw new Error(`${description} was not handled`)
        }
        await sleep(RETRY_DELAY_MS)
    }
}
