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

vi.mock('expo-file-system', () => ({
    File: class {},
    FileMode: {},
    Paths: {},
}))

const { TORN_TAIL_BYTES, truncatedLength, usedBytesOf } =
    await import('../keyValueTruncation')

// MMKV's data file opens with the used size as a little-endian u32.
const headerFor = (actualSize: number): Uint8Array =>
    new Uint8Array([
        actualSize & 0xff,
        (actualSize >>> 8) & 0xff,
        (actualSize >>> 16) & 0xff,
        (actualSize >>> 24) & 0xff,
    ])

describe('truncatedLength', () => {
    it('drops the torn tail from the used bytes, header included', () => {
        expect(truncatedLength(headerFor(300))).toBe(4 + 300 - TORN_TAIL_BYTES)
    })

    it('reads a size that spans more than one byte', () => {
        expect(truncatedLength(headerFor(0x01_02_03))).toBe(
            4 + 0x01_02_03 - TORN_TAIL_BYTES,
        )
    })

    it.each([0, 1, TORN_TAIL_BYTES])(
        'never goes below the header for a used size of %i',
        actualSize => {
            expect(truncatedLength(headerFor(actualSize))).toBe(4)
        },
    )

    it('treats a header shorter than four bytes as empty', () => {
        expect(truncatedLength(new Uint8Array([9, 9]))).toBe(4)
    })
})

describe('usedBytesOf', () => {
    it('adds the header to the stored size', () => {
        expect(usedBytesOf(headerFor(300))).toBe(304)
    })

    it('reads the top bit as part of an unsigned size', () => {
        expect(usedBytesOf(headerFor(0x80_00_00_00))).toBe(4 + 0x80_00_00_00)
    })
})
