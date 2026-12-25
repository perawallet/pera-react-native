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

import { describe, expect, it, vi } from 'vitest'

const kms = vi.hoisted(() => ({
    argon2idDerive: vi.fn(async () => new Uint8Array(32).fill(1)),
    zeroBytes: vi.fn((buffer: Uint8Array) => buffer.fill(0)),
}))

vi.mock('@perawallet/wallet-core-kms', () => kms)

import { unlockScenarios } from '../unlock'

describe('unlockScenarios', () => {
    it('times the planned PIN cost first', async () => {
        const [planned] = unlockScenarios

        await planned.run(undefined)

        expect(planned.id).toBe('unlock.argon2id-64mib-t3')
        expect(kms.argon2idDerive).toHaveBeenCalledWith(
            expect.any(Uint8Array),
            expect.any(Uint8Array),
            { timeCost: 3, memoryCost: 64, parallelism: 1, outputLength: 32 },
        )
    })

    it('wipes every derived key', async () => {
        for (const scenario of unlockScenarios) {
            kms.zeroBytes.mockClear()

            await scenario.run(undefined)

            expect(kms.zeroBytes).toHaveBeenCalledWith(new Uint8Array(32))
        }
    })
})
