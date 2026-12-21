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
import type { CardTransportResponse } from '../transport'
import {
    awaitVerificationSessionResponse,
    CardVerificationSessionNotReadyError,
    VERIFICATION_SESSION_WAIT_LIMIT_MS,
} from '../verification-session'

const pending = (retryAfterMs?: number): CardTransportResponse<unknown> => ({
    data: { sessionUrl: null },
    status: 202,
    statusText: 'Accepted',
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
})

const ready: CardTransportResponse<unknown> = {
    data: { sessionUrl: 'https://kyc.example/session' },
    status: 200,
    statusText: 'OK',
}

describe('awaitVerificationSessionResponse', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('returns an answer that is not a 202 without waiting', async () => {
        const send = vi.fn().mockResolvedValue(ready)
        const onPending = vi.fn()

        const response = await awaitVerificationSessionResponse({
            send,
            onPending,
        })

        expect(response).toBe(ready)
        expect(send).toHaveBeenCalledTimes(1)
        expect(onPending).not.toHaveBeenCalled()
    })

    it('asks again after Retry-After until the link is ready', async () => {
        const send = vi
            .fn()
            .mockResolvedValueOnce(pending(5000))
            .mockResolvedValueOnce(pending(5000))
            .mockResolvedValueOnce(ready)
        const onPending = vi.fn()

        const result = awaitVerificationSessionResponse({ send, onPending })
        await vi.advanceTimersByTimeAsync(4999)
        expect(send).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)
        expect(send).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(5000)

        await expect(result).resolves.toBe(ready)
        expect(send).toHaveBeenCalledTimes(3)
        expect(onPending).toHaveBeenCalledTimes(1)
    })

    it('never asks more often than the floor, whatever Retry-After says', async () => {
        const send = vi
            .fn()
            .mockResolvedValueOnce(pending(1000))
            .mockResolvedValueOnce(ready)

        const result = awaitVerificationSessionResponse({
            send,
            minRetryMs: 20_000,
        })
        await vi.advanceTimersByTimeAsync(19_999)
        expect(send).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)

        await expect(result).resolves.toBe(ready)
    })

    it('waits the default floor when the 202 carries no Retry-After', async () => {
        const send = vi
            .fn()
            .mockResolvedValueOnce(pending())
            .mockResolvedValueOnce(ready)

        const result = awaitVerificationSessionResponse({ send })
        await vi.advanceTimersByTimeAsync(1999)
        expect(send).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(1)

        await expect(result).resolves.toBe(ready)
    })

    it('gives up once the next request would land past the wait limit', async () => {
        const send = vi.fn().mockResolvedValue(pending(60_000))

        const result = awaitVerificationSessionResponse({ send })
        const rejection = expect(result).rejects.toBeInstanceOf(
            CardVerificationSessionNotReadyError,
        )
        await vi.advanceTimersByTimeAsync(VERIFICATION_SESSION_WAIT_LIMIT_MS)

        await rejection
        // The first 202 starts the clock; five more fit inside five minutes.
        expect(send).toHaveBeenCalledTimes(6)
    })

    it('stops waiting when the caller aborts', async () => {
        const send = vi.fn().mockResolvedValue(pending(30_000))
        const controller = new AbortController()

        const result = awaitVerificationSessionResponse({
            send,
            signal: controller.signal,
        })
        const rejection = expect(result).rejects.toThrow()
        await vi.advanceTimersByTimeAsync(1000)
        controller.abort()

        await rejection
        await vi.advanceTimersByTimeAsync(60_000)
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('does not start a wait once the caller has already aborted', async () => {
        const controller = new AbortController()
        const send = vi.fn().mockImplementation(async () => {
            controller.abort()
            return pending(1000)
        })

        await expect(
            awaitVerificationSessionResponse({
                send,
                signal: controller.signal,
            }),
        ).rejects.toThrow()
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('marks a link that never arrived as an expected failure', () => {
        expect(
            new CardVerificationSessionNotReadyError().metadata.expected,
        ).toBe(true)
    })
})
