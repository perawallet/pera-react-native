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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger } from '../../utils/logging'
import { decodeFromBase64 } from '../../utils/strings'
import { parseBridgedRead } from '../read-result'

const identity = (value: unknown) => value

describe('parseBridgedRead', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('decodes a read through parseValue', () => {
        const result = parseBridgedRead(
            { status: 'read', value: 'AQID' },
            value => decodeFromBase64(value as string),
        )

        expect(result).toEqual({
            status: 'read',
            value: new Uint8Array([1, 2, 3]),
        })
    })

    it('decodes absent', () => {
        expect(parseBridgedRead({ status: 'absent' }, identity)).toEqual({
            status: 'absent',
        })
    })

    it.each(['locked', 'corrupt', 'undecryptable', 'unavailable', 'unknown'])(
        'decodes failed with reason %s',
        reason => {
            expect(
                parseBridgedRead({ status: 'failed', reason }, identity),
            ).toEqual({ status: 'failed', reason })
        },
    )

    it.each([
        ['an unknown status "error"', { status: 'error' }],
        ['an unknown status "ok"', { status: 'ok', value: 'AQID' }],
        ['a missing status', { value: 'AQID' }],
        ['null', null],
        ['undefined', undefined],
        ['a string', 'read'],
        ['a number', 42],
        ['an array', []],
        ['failed with no reason', { status: 'failed' }],
        [
            'failed with an unknown reason',
            { status: 'failed', reason: 'keychain-locked' },
        ],
    ])('treats %s as failed with reason unknown', (_name, raw) => {
        expect(parseBridgedRead(raw, identity)).toEqual({
            status: 'failed',
            reason: 'unknown',
        })
    })

    it.each([
        ['null value', { status: 'read', value: null }],
        ['no value key', { status: 'read' }],
    ])(
        'treats a read with %s as corrupt without calling parseValue',
        (_name, raw) => {
            const parseValue = vi.fn(identity)

            const result = parseBridgedRead(raw, parseValue)

            expect(result).toEqual({ status: 'failed', reason: 'corrupt' })
            expect(parseValue).not.toHaveBeenCalled()
        },
    )

    it.each([
        ['an empty string', ''],
        ['an empty array', []],
        ['zero', 0],
        ['false', false],
    ])('decodes a read of %s as read, not corrupt', (_name, value) => {
        expect(parseBridgedRead({ status: 'read', value }, identity)).toEqual({
            status: 'read',
            value,
        })
    })

    it('treats a throwing parseValue as corrupt without throwing or logging', () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const error = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const result = parseBridgedRead(
            { status: 'read', value: 'AAAA' },
            () => {
                throw new Error('secret-ish AAAA')
            },
        )

        expect(result).toEqual({ status: 'failed', reason: 'corrupt' })
        expect(warn).not.toHaveBeenCalled()
        expect(error).not.toHaveBeenCalled()
    })

    it('does not throw on a map whose accessors throw', () => {
        const hostile = {
            get status(): string {
                throw new Error('boom')
            },
        }

        expect(parseBridgedRead(hostile, identity)).toEqual({
            status: 'failed',
            reason: 'unknown',
        })
    })
})
