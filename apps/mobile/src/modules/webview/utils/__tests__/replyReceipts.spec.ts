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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    REPLY_RECEIPT_GRACE_MS,
    REPLY_RECEIPT_TIMEOUT_MS,
    claimReplyReceipt,
    createReplyReceipt,
} from '../replyReceipts'

const app = vi.hoisted(() => ({
    currentState: 'active',
    listeners: new Set<(state: string) => void>(),
}))

vi.mock('react-native', () => ({
    Linking: { openURL: vi.fn() },
    AppState: {
        get currentState() {
            return app.currentState
        },
        addEventListener: (
            _type: string,
            listener: (state: string) => void,
        ) => {
            app.listeners.add(listener)
            return { remove: () => app.listeners.delete(listener) }
        },
    },
}))

vi.mock('react-native-webview', () => ({ default: {} }))

const changeAppState = (state: string) => {
    app.currentState = state
    for (const listener of app.listeners) listener(state)
}

/** The settled answer, or 'waiting'. */
const outcomeOf = (arrived: Promise<boolean>) => {
    let outcome: boolean | 'waiting' = 'waiting'
    void arrived.then(value => {
        outcome = value
    })
    return () => outcome
}

const posted = (message: string): unknown => JSON.parse(message)

describe('replyReceipts', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        app.currentState = 'active'
        app.listeners.clear()
    })

    afterEach(async () => {
        changeAppState('active')
        await vi.runAllTimersAsync()
        vi.useRealTimers()
    })

    it('is true once its own message comes back', async () => {
        const receipt = createReplyReceipt()
        const outcome = outcomeOf(receipt.arrived)

        expect(claimReplyReceipt(posted(receipt.message))).toBe(true)
        await vi.advanceTimersByTimeAsync(0)

        expect(outcome()).toBe(true)
    })

    it('carries a different 128-bit value every time', () => {
        const first = posted(createReplyReceipt().message)
        const second = posted(createReplyReceipt().message)

        expect(first).toEqual({
            peraReceipt: expect.stringMatching(/^[0-9a-f]{32}$/),
        })
        expect(first).not.toEqual(second)
    })

    it('is false once the wait and the grace are over', async () => {
        const outcome = outcomeOf(createReplyReceipt().arrived)

        await vi.advanceTimersByTimeAsync(
            REPLY_RECEIPT_TIMEOUT_MS + REPLY_RECEIPT_GRACE_MS - 1,
        )
        expect(outcome()).toBe('waiting')
        await vi.advanceTimersByTimeAsync(1)

        expect(outcome()).toBe(false)
    })

    it('ignores made-up values without settling a pending one', async () => {
        const outcome = outcomeOf(createReplyReceipt().arrived)

        expect(claimReplyReceipt({ peraReceipt: '0'.repeat(32) })).toBe(true)
        await vi.advanceTimersByTimeAsync(0)

        expect(outcome()).toBe('waiting')
    })

    it('changes nothing when a value is used again', async () => {
        const receipt = createReplyReceipt()
        const outcome = outcomeOf(receipt.arrived)
        claimReplyReceipt(posted(receipt.message))

        expect(claimReplyReceipt(posted(receipt.message))).toBe(true)
        await vi.runAllTimersAsync()

        expect(outcome()).toBe(true)
    })

    it.each([
        null,
        'peraReceipt',
        ['peraReceipt'],
        { peraReceipt: 1 },
        { jsonrpc: '2.0', method: 'getAddresses' },
    ])('does not claim %j', data => {
        expect(claimReplyReceipt(data)).toBe(false)
    })

    it('waits for the app to be active again when the wait ends in the background', async () => {
        const outcome = outcomeOf(createReplyReceipt().arrived)
        changeAppState('background')

        await vi.advanceTimersByTimeAsync(REPLY_RECEIPT_TIMEOUT_MS * 3)
        expect(outcome()).toBe('waiting')
        changeAppState('active')
        await vi.advanceTimersByTimeAsync(REPLY_RECEIPT_GRACE_MS)

        expect(outcome()).toBe(false)
        expect(app.listeners.size).toBe(0)
    })

    it('counts a receipt that lands in the grace after the app resumes', async () => {
        const receipt = createReplyReceipt()
        const outcome = outcomeOf(receipt.arrived)
        changeAppState('background')
        await vi.advanceTimersByTimeAsync(REPLY_RECEIPT_TIMEOUT_MS)

        changeAppState('active')
        await vi.advanceTimersByTimeAsync(REPLY_RECEIPT_GRACE_MS - 1)
        claimReplyReceipt(posted(receipt.message))
        await vi.advanceTimersByTimeAsync(0)

        expect(outcome()).toBe(true)
    })
})
