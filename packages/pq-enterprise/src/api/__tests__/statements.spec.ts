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

import { sha256 } from '@noble/hashes/sha2.js'
import { describe, expect, it } from 'vitest'
import {
    actionChallenge,
    approvalChallenge,
    decisionTimestamp,
    jcs,
} from '../statements'

const utf8 = (text: string) => new TextEncoder().encode(text)

describe('jcs', () => {
    it('sorts keys and escapes values', () => {
        expect(jcs({ b: '2', a: 'say "hi"' })).toBe(
            '{"a":"say \\"hi\\"","b":"2"}',
        )
    })
})

describe('actionChallenge', () => {
    it('hashes the tagged canonical statement with the body digest in standard base64', () => {
        const expected = sha256(
            utf8(
                'fractal/action/v1' +
                    '{"bodySha256":"47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=","challenge":"c1","method":"POST","origin":"http://localhost:3000","path":"/v1/x"}',
            ),
        )

        const actual = actionChallenge({
            challenge: 'c1',
            method: 'POST',
            path: '/v1/x',
            body: '',
            origin: 'http://localhost:3000',
        })

        expect(actual).toEqual(expected)
    })
})

describe('approvalChallenge', () => {
    it('uses the approval tag', () => {
        const statement = {
            approvalId: 'apr_1',
            subjectDigest: 'ZA==',
            value: 'approve',
            decidedAt: '2026-01-01T00:00:00Z',
        }

        expect(approvalChallenge(statement)).toEqual(
            sha256(utf8('fractal/approval/v1' + jcs(statement))),
        )
    })
})

describe('decisionTimestamp', () => {
    it.each([
        ['2026-01-01T00:00:00.120Z', '2026-01-01T00:00:00.12Z'],
        ['2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00Z'],
        ['2026-01-01T00:00:00.123Z', '2026-01-01T00:00:00.123Z'],
    ])('formats %s the way Go RFC3339Nano does', (iso, expected) => {
        expect(decisionTimestamp(new Date(iso))).toBe(expected)
    })
})
