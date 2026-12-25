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

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { scanFlatKeystore } from '../scanFlatKeystore'

const mocks = vi.hoisted(() => ({
    readMasterKey: vi.fn(),
    storage: {
        getAllKeys: vi.fn((): string[] => []),
        getString: vi.fn((key: string): string | undefined => `sealed ${key}`),
    },
}))

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    METADATA_PREFIX: 'k/',
    MATERIAL_PREFIX: 'm/',
    readMasterKey: mocks.readMasterKey,
    storage: mocks.storage,
}))

const ZEROED = Array(32).fill(0)

describe('scanFlatKeystore', () => {
    let keystoreBuffer: Uint8Array

    beforeEach(() => {
        vi.clearAllMocks()
        keystoreBuffer = new Uint8Array(32).fill(7)
        mocks.readMasterKey.mockResolvedValue(keystoreBuffer)
        mocks.storage.getAllKeys.mockReturnValue(['k/a', 'a', 'm/a', 'b'])
    })

    it('hands each bare-id payload over with a live key, then zeroes both copies of it', async () => {
        const seen: Uint8Array[] = []
        const visit = vi.fn(async (_payload: string, key: Uint8Array) => {
            expect(key[0]).toBe(7)
            seen.push(key)
        })

        await expect(scanFlatKeystore({}, visit)).resolves.toBe(true)

        expect(visit.mock.calls.map(([payload]) => payload)).toEqual([
            'sealed a',
            'sealed b',
        ])
        expect(Array.from(seen[0])).toEqual(ZEROED)
        expect(Array.from(keystoreBuffer)).toEqual(ZEROED)
    })

    it('goes on past a payload that fails, reports it, and still zeroes the key', async () => {
        const seen: Uint8Array[] = []
        const visit = vi.fn(async (payload: string, key: Uint8Array) => {
            seen.push(key)
            if (payload === 'sealed a') throw new Error('cannot open')
        })

        await expect(scanFlatKeystore({}, visit)).resolves.toBe(false)

        expect(visit).toHaveBeenCalledTimes(2)
        expect(Array.from(seen[0])).toEqual(ZEROED)
        expect(Array.from(keystoreBuffer)).toEqual(ZEROED)
    })

    it('zeroes the key when no payload could be read', async () => {
        const key = new Uint8Array(32).fill(7)
        mocks.storage.getString.mockImplementationOnce(() => {
            throw new Error('storage unavailable')
        })
        mocks.storage.getString.mockReturnValueOnce(undefined)
        const visit = vi.fn()

        await expect(
            scanFlatKeystore({ readMasterKey: async () => key }, visit),
        ).resolves.toBe(false)

        expect(visit).not.toHaveBeenCalled()
        expect(Array.from(key)).toEqual(ZEROED)
    })
})
