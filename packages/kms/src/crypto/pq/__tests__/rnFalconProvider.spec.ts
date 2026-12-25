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

import { createRNFalconProvider } from '../rnFalconProvider'

const generateKey = vi.hoisted(() => vi.fn())

vi.mock('../falconModule', () => ({
    getFalconModule: () => ({ publicKeySize: 3, generateKey }),
}))

describe('createRNFalconProvider', () => {
    beforeEach(() => {
        generateKey.mockReset().mockReturnValue({
            publicKey: new Uint8Array([1, 2, 3]).buffer,
            privateKey: new Uint8Array([7, 8, 9, 10]).buffer,
        })
    })

    it('hands the native module only the bytes the seed view covers', () => {
        const backing = new Uint8Array([99, 11, 12, 13, 99])
        // Read during the call: the copy may be wiped once it returns.
        let received: number[] = []
        generateKey.mockImplementationOnce((buffer: ArrayBuffer) => {
            received = Array.from(new Uint8Array(buffer))
            return {
                publicKey: new ArrayBuffer(3),
                privateKey: new ArrayBuffer(4),
            }
        })

        createRNFalconProvider().generateKeypairFromSeed(backing.subarray(1, 4))

        expect(generateKey.mock.calls[0][0]).toBeInstanceOf(ArrayBuffer)
        expect(received).toEqual([11, 12, 13])
    })

    it('keeps the public and secret halves apart', () => {
        const provider = createRNFalconProvider()

        expect(provider.publicKeyLength).toBe(3)
        expect(provider.generateKeypairFromSeed(new Uint8Array(48))).toEqual({
            publicKey: new Uint8Array([1, 2, 3]),
            secretKey: new Uint8Array([7, 8, 9, 10]),
        })
    })
})
