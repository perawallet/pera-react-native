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
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'
import {
    describeLegacyCountRead,
    describeLegacySecretRead,
} from '../describeLegacyRead'

describe('describeLegacySecretRead', () => {
    it.each([
        [readValue(new Uint8Array(64).fill(0xab)), 'read (64 B)'],
        [readValue(new Uint8Array(0)), 'read (empty)'],
        [readAbsent(), 'absent'],
        [readFailed('locked'), 'failed: locked'],
    ])('labels %j as %s', (read, label) => {
        expect(describeLegacySecretRead(read)).toBe(label)
    })

    it('never includes the bytes', () => {
        const label = describeLegacySecretRead(
            readValue(new Uint8Array([1, 2, 3, 171, 205])),
        )

        expect(label).not.toMatch(/171|205|ab|cd|AQID/i)
    })
})

describe('describeLegacyCountRead', () => {
    it.each([
        [readValue(3), 'read (3)'],
        [readAbsent(), 'absent'],
        [readFailed('corrupt'), 'failed: corrupt'],
    ])('labels %j as %s', (read, label) => {
        expect(describeLegacyCountRead(read)).toBe(label)
    })
})
