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

import { describe, expect, it } from 'vitest'
import {
    readAttempts,
    sealAttempts,
    type AttemptState,
} from '../attemptCounter'
import { VaultUnreadableError } from '../errors'
import { sealKey } from '../slotCrypto'
import type { SlotFile } from '../slotFile'

const attemptKey = new Uint8Array(32).fill(1)

const state: AttemptState = {
    failedAttempts: 6,
    lockoutEndTime: 1_700_000_000_000,
    monotonicLockout: { bootId: 'boot', endElapsedMs: 90_000 },
}

const fileWith = (attempts: SlotFile['attempts']) => ({ attempts }) as SlotFile

describe('attempt counter', () => {
    it.each<[string, AttemptState]>([
        ['a running lockout', state],
        [
            'no lockout',
            {
                failedAttempts: 0,
                lockoutEndTime: null,
                monotonicLockout: null,
            },
        ],
    ])('round-trips a state with %s', async (_, value) => {
        const sealed = await sealAttempts(value, attemptKey)

        expect(await readAttempts(fileWith(sealed), attemptKey)).toEqual(value)
    })

    it('refuses an altered counter instead of resetting it', async () => {
        const sealed = await sealAttempts(state, attemptKey)
        const content = Buffer.from(sealed.content, 'base64')
        content[0] ^= 1
        const tampered = { ...sealed, content: content.toString('base64') }

        await expect(
            readAttempts(fileWith(tampered), attemptKey),
        ).rejects.toThrow(VaultUnreadableError)
    })

    it('refuses a counter sealed under another device secret', async () => {
        const sealed = await sealAttempts(state, attemptKey)

        await expect(
            readAttempts(fileWith(sealed), new Uint8Array(32).fill(2)),
        ).rejects.toThrow(VaultUnreadableError)
    })

    it.each<[string, string]>([
        ['a negative count', '{"failedAttempts":-1,"lockoutEndTime":null}'],
        ['a missing deadline', '{"failedAttempts":0}'],
        ['a non-object', '7'],
        ['invalid JSON', '{'],
    ])('refuses an authentic payload with %s', async (_, payload) => {
        const sealed = await sealKey(
            attemptKey,
            new TextEncoder().encode(payload),
        )

        await expect(
            readAttempts(fileWith(sealed), attemptKey),
        ).rejects.toThrow(VaultUnreadableError)
    })
})
