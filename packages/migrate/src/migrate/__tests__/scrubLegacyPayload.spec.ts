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

import { describe, it, expect } from 'vitest'
import {
    isRead,
    readAbsent,
    readFailed,
    readValue,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import type { LegacyMigrationData } from '@perawallet/wallet-extension-platform'
import { scrubLegacyPayloadSecrets } from '../scrubLegacyPayload'

const isZeroed = (read: ReadResult<Uint8Array>): boolean =>
    isRead(read) && read.value.every(b => b === 0)

const buildData = (
    overrides: Partial<LegacyMigrationData> = {},
): LegacyMigrationData =>
    ({
        auth: { pin: readValue(new Uint8Array(6).fill(7)) },
        accounts: [
            { address: 'A', secretKey: readValue(new Uint8Array(32).fill(1)) },
            { address: 'B', secretKey: readAbsent() },
        ],
        hdSeeds: [
            {
                walletId: 'w1',
                entropy: readValue(new Uint8Array(32).fill(2)),
                keys: [
                    {
                        address: 'K1',
                        privateKey: readValue(new Uint8Array(32).fill(3)),
                    },
                    { address: 'K2', privateKey: readAbsent() },
                ],
            },
        ],
        ...overrides,
    }) as unknown as LegacyMigrationData

describe('scrubLegacyPayloadSecrets', () => {
    it('zeroes the auth pin, account secret keys, wallet entropy, and HD private keys', () => {
        const data = buildData()

        scrubLegacyPayloadSecrets(data)

        expect(isZeroed(data.auth.pin)).toBe(true)
        expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
        expect(isZeroed(data.hdSeeds[0].entropy)).toBe(true)
        expect(isZeroed(data.hdSeeds[0].keys[0].privateKey)).toBe(true)
    })

    it('leaves absent and failed reads alone without throwing', () => {
        const data = buildData({
            auth: { pin: readAbsent() },
            accounts: [{ address: 'B', secretKey: readAbsent() } as never],
            hdSeeds: [
                { walletId: 'w', entropy: readAbsent(), keys: [] } as never,
            ],
        })

        expect(() => scrubLegacyPayloadSecrets(data)).not.toThrow()
    })

    it('ignores failed reads, which hold no bytes', () => {
        const data = buildData({
            auth: { pin: readFailed('locked') },
            accounts: [
                { address: 'B', secretKey: readFailed('corrupt') } as never,
            ],
            hdSeeds: [
                {
                    walletId: 'w',
                    entropy: readFailed('unavailable'),
                    keys: [{ address: 'K', privateKey: readFailed('unknown') }],
                } as never,
            ],
        })

        expect(() => scrubLegacyPayloadSecrets(data)).not.toThrow()
    })
})
