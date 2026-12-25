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

// @vitest-environment node

import { describe, expect, it } from 'vitest'
import {
    encodeWatchReply,
    parseWatchAction,
    watchRequestRefOf,
} from '../protocol'

describe('parseWatchAction', () => {
    it('reads an approve', () => {
        expect(
            parseWatchAction(
                '{"type":"approve","requestId":"dapp:r-1","digest":"ab"}',
            ),
        ).toEqual({ type: 'approve', requestId: 'dapp:r-1', digest: 'ab' })
    })

    it.each([
        ['broken JSON', '{"type":'],
        ['an unknown type', '{"type":"send"}'],
        ['an approve without a digest', '{"type":"approve","requestId":"x"}'],
        ['a non-object', '"refresh"'],
    ])('returns null for %s', (_label, body) => {
        expect(parseWatchAction(body)).toBeNull()
    })
})

describe('watchRequestRefOf', () => {
    it('splits on the first colon only', () => {
        expect(watchRequestRefOf('dapp:wc:42')).toEqual({
            source: 'dapp',
            id: 'wc:42',
        })
        expect(watchRequestRefOf('multisig:sr-1')).toEqual({
            source: 'multisig',
            id: 'sr-1',
        })
    })

    it.each(['sr-1', 'wallet:sr-1', 'dapp:', ':sr-1', 'multisig:../1'])(
        'returns null for %s',
        requestId => {
            expect(watchRequestRefOf(requestId)).toBeNull()
        },
    )
})

describe('encodeWatchReply', () => {
    it('wraps the outcome', () => {
        expect(encodeWatchReply('openPhone')).toBe('{"outcome":"openPhone"}')
    })
})
