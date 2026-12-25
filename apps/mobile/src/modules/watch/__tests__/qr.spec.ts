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
import { create } from 'qrcode'
import { qrMatrixOf } from '../qr'

const URI =
    'algorand://CBLWUF6ZT4ZEN2RLTO5P4ICXDPQ4RRXSJ6JVKLKJZ3MZQ2A3QVUQ2DPLOA'

const isDark = (modules: string, size: number, row: number, col: number) => {
    const index = row * size + col
    const byte = parseInt(
        modules.slice((index >> 3) * 2, (index >> 3) * 2 + 2),
        16,
    )
    return (byte & (0x80 >> (index & 7))) !== 0
}

describe('qrMatrixOf', () => {
    it('packs every module of the code, row-major, into hex', () => {
        const expected = create(URI, { errorCorrectionLevel: 'M' }).modules

        const matrix = qrMatrixOf(URI)

        expect(matrix.size).toBe(expected.size)
        expect(matrix.modules).toHaveLength(
            Math.ceil(expected.size ** 2 / 8) * 2,
        )
        for (let row = 0; row < expected.size; row++) {
            for (let col = 0; col < expected.size; col++) {
                expect(isDark(matrix.modules, matrix.size, row, col)).toBe(
                    expected.data[row * expected.size + col] === 1,
                )
            }
        }
    })

    it('starts with a finder pattern: the top-left 7 modules of row 0 are dark', () => {
        const matrix = qrMatrixOf(URI)

        for (let col = 0; col < 7; col++) {
            expect(isDark(matrix.modules, matrix.size, 0, col)).toBe(true)
        }
        expect(isDark(matrix.modules, matrix.size, 0, 7)).toBe(false)
    })

    it('gives the same matrix for the same payload', () => {
        expect(qrMatrixOf(URI)).toEqual(qrMatrixOf(URI))
    })
})
