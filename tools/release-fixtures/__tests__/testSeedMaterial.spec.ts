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

import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { KeystoreRecord } from '../keystoreRecords'
import { testSeedViolations } from '../testSeedMaterial'

const ENTROPY_HEX = '11'.repeat(32)
const entropy = Uint8Array.from(Buffer.from(ENTROPY_HEX, 'hex'))
const random = (size: number) => Uint8Array.from(randomBytes(size))

const record = (
    id: string,
    overrides: Partial<KeystoreRecord> = {},
): KeystoreRecord => ({
    id,
    layout: 'split',
    metadata: {},
    ...overrides,
})

const root = record('root', { type: 'hd-root-key', secret: random(64) })
const entropyChild = record('entropy', {
    metadata: { parentKeyId: 'root', entropyKey: true },
    secret: entropy,
})

describe('testSeedViolations', () => {
    it('passes an hd root through its entropy child, and a derived child through its parent', () => {
        const derived = record('derived', {
            metadata: { parentKeyId: 'root' },
            secret: random(32),
        })

        expect(
            testSeedViolations([root, entropyChild, derived], ENTROPY_HEX),
        ).toEqual([])
    })

    it('passes a passkey reached through a chain of parents', () => {
        const main = record('main', {
            type: 'hd-derived-p256',
            metadata: { parentKeyId: 'root' },
            secret: random(32),
        })
        const passkey = record('passkey', {
            type: 'hd-derived-p256',
            metadata: { parentKeyId: 'main' },
            secret: random(32),
        })

        expect(
            testSeedViolations(
                [root, entropyChild, main, passkey],
                ENTROPY_HEX,
            ),
        ).toEqual([])
    })

    it('passes an Ed25519 secret key that starts with the entropy', () => {
        const algo25 = record('algo25', {
            secret: Uint8Array.from([...entropy, ...random(32)]),
        })

        expect(testSeedViolations([algo25], ENTROPY_HEX)).toEqual([])
    })

    it('flags random bytes with no parent', () => {
        const stray = record('stray', { secret: random(32) })

        expect(testSeedViolations([stray], ENTROPY_HEX)).toEqual([
            'stray: secret is not derived from the test seed',
        ])
    })

    it('flags a missing parent', () => {
        const orphan = record('orphan', {
            metadata: { parentKeyId: 'gone' },
            secret: random(32),
        })

        expect(testSeedViolations([orphan], ENTROPY_HEX)).toEqual([
            'orphan: parent gone is missing',
        ])
    })

    it('flags a cycle', () => {
        const a = record('a', {
            metadata: { parentKeyId: 'b' },
            secret: random(32),
        })
        const b = record('b', {
            metadata: { parentKeyId: 'a' },
            secret: random(32),
        })

        expect(testSeedViolations([a, b], ENTROPY_HEX)).toEqual([
            'a: parent chain is a cycle',
            'b: parent chain is a cycle',
        ])
    })

    it('flags an entropy child holding other bytes', () => {
        const wrong = { ...entropyChild, secret: random(32) }

        expect(testSeedViolations([root, wrong], ENTROPY_HEX).length).toBe(2)
    })
})
