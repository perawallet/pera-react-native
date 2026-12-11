/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from '../shared/sha256.js'

const reference = (text: string): string =>
    createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')

describe('sha256Hex', () => {
    it.each([
        ['empty', ''],
        ['abc', 'abc'],
        ['55 chars, the last that pads into one block', 'a'.repeat(55)],
        ['56 chars, whose length spills into a second block', 'b'.repeat(56)],
        ['64 chars, exactly one block', 'c'.repeat(64)],
        ['119 chars', 'd'.repeat(119)],
        [
            'two-, three- and four-byte code points',
            `a ${String.fromCodePoint(0xe9, 0x20ac, 0x1f600)} c`,
        ],
        ['a lone high surrogate', 'x\ud800y'],
        ['a lone low surrogate', 'x\udc00y'],
    ])('matches node:crypto for %s', (_, text) => {
        expect(sha256Hex(text)).toBe(reference(text))
    })

    it('matches node:crypto over a few kilobytes of SQL-like text', () => {
        const text = 'CREATE TABLE `t` (`id` text NOT NULL);\n'.repeat(200)

        expect(sha256Hex(text)).toBe(reference(text))
    })
})
