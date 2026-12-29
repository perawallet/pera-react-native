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
    addressCodecs,
    type AddressCodec,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type {
    IntentKey,
    SubmissionAttempt,
} from '@perawallet/wallet-core-signing'
import type { SendIntent } from '../repeat-send'

const mocks = vi.hoisted(() => ({
    getOpenSubmissionAttempts: vi.fn(),
    getConfirmedSubmissionAttempts: vi.fn(),
    reconcileOpenSubmissions: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    ...mocks,
    STALE_OPEN_ATTEMPT_MS: 1000,
}))

import { checkRepeatSend } from '../repeat-send'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const INTENT: SendIntent = {
    sender: 'A',
    receiver: 'B',
    assetId: '99',
    baseUnits: '1000000',
}

const attempt = (
    intentKey: IntentKey | null,
    row: Partial<SubmissionAttempt> = {},
) =>
    ({
        id: 'first',
        status: 'submitted',
        replacesAttemptId: null,
        ...row,
        intentKey,
    }) as SubmissionAttempt
const SENT: IntentKey = { kind: 'send', ...INTENT }

const check = (intent = INTENT, scope = SCOPE) => checkRepeatSend(scope, intent)

describe('checkRepeatSend', () => {
    beforeEach(() => {
        vi.resetAllMocks()
        mocks.reconcileOpenSubmissions.mockResolvedValue({})
        mocks.getOpenSubmissionAttempts.mockResolvedValue([])
        mocks.getConfirmedSubmissionAttempts.mockResolvedValue([])
    })
    afterEach(() => addressCodecs.reset())

    it('may land while the earlier identical send stays open', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([attempt(SENT)])

        await expect(check()).resolves.toBe('may-land')
        expect(mocks.reconcileOpenSubmissions).toHaveBeenCalledWith('algorand')
    })

    it('landed once the check itself sees the earlier send confirm', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValueOnce([attempt(SENT)])
        mocks.getConfirmedSubmissionAttempts
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([attempt(SENT, { status: 'confirmed' })])

        await expect(check()).resolves.toBe('landed')
    })

    it('landed when a background sync settled the earlier send first', async () => {
        const before = Date.now()
        mocks.getConfirmedSubmissionAttempts.mockResolvedValue([
            attempt(SENT, { status: 'confirmed' }),
        ])

        await expect(check()).resolves.toBe('landed')
        expect(mocks.reconcileOpenSubmissions).not.toHaveBeenCalled()
        const { scope, resolvedAfter } =
            mocks.getConfirmedSubmissionAttempts.mock.calls[0][0]
        expect(scope).toEqual(SCOPE)
        expect(resolvedAfter).toBeGreaterThanOrEqual(before - 10 * 60 * 1000)
        expect(resolvedAfter).toBeLessThanOrEqual(Date.now() - 10 * 60 * 1000)
    })

    it('landed while it is on chain but not final', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([
            attempt(SENT, { status: 'confirming' }),
        ])

        await expect(check()).resolves.toBe('landed')
    })

    it('is clear once the earlier send failed or expired', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValueOnce([attempt(SENT)])

        await expect(check()).resolves.toBe('clear')
    })

    it.each([
        ['sender', { sender: 'C' }],
        ['recipient', { receiver: 'C' }],
        ['asset', { assetId: '100' }],
        ['amount', { baseUnits: '1000001' }],
    ])('ignores a send with another %s', async (_field, other) => {
        const another = attempt({ ...SENT, ...other } as IntentKey)
        mocks.getOpenSubmissionAttempts.mockResolvedValue([another])
        mocks.getConfirmedSubmissionAttempts.mockResolvedValue([another])

        await expect(check()).resolves.toBe('clear')
        expect(mocks.reconcileOpenSubmissions).not.toHaveBeenCalled()
    })

    it('ignores attempts that are not sends', async () => {
        const others = [
            attempt(null),
            attempt({ kind: 'card', action: 'deposit', baseUnits: '1000000' }),
        ]
        mocks.getOpenSubmissionAttempts.mockResolvedValue(others)
        mocks.getConfirmedSubmissionAttempts.mockResolvedValue(others)

        await expect(check()).resolves.toBe('clear')
    })

    const replacement = { id: 'second', replacesAttemptId: 'first' }

    it('ignores a send the user cancelled', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([
            attempt(SENT),
            attempt(null, replacement),
        ])

        await expect(check()).resolves.toBe('clear')
    })

    it('may land when the cancel got no answer', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([
            attempt(SENT),
            attempt(null, { ...replacement, status: 'unknown' }),
        ])

        await expect(check()).resolves.toBe('may-land')
    })

    it.each([
        ['submitted', 'may-land'],
        ['confirming', 'landed'],
    ] as const)('counts a %s speed-up as %s', async (status, state) => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([
            attempt(SENT),
            attempt(SENT, { ...replacement, status }),
        ])

        await expect(check()).resolves.toBe(state)
    })

    it('matches another spelling of the same address', async () => {
        addressCodecs.register({
            chainId: 'ethereum',
            areEqual: (a: string, b: string) =>
                a.toLowerCase() === b.toLowerCase(),
        } as AddressCodec)
        mocks.getOpenSubmissionAttempts.mockResolvedValue([
            attempt({ ...SENT, sender: '0xAB', receiver: '0xCD' } as IntentKey),
        ])

        await expect(
            check(
                { ...INTENT, sender: '0xab', receiver: '0xcd' },
                { chainId: 'ethereum', networkId: 'mainnet' },
            ),
        ).resolves.toBe('may-land')
    })

    it('still may land when the chain cannot be asked', async () => {
        mocks.getOpenSubmissionAttempts.mockResolvedValue([attempt(SENT)])
        mocks.reconcileOpenSubmissions.mockRejectedValue(new Error('offline'))

        await expect(check()).resolves.toBe('may-land')
    })
})
