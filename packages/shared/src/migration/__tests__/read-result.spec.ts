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
import * as readResultModule from '../read-result'
import {
    isFailed,
    isRead,
    matchRead,
    readAbsent,
    readFailed,
    readValue,
    treatFailedAsAbsent,
    unreachableRead,
} from '../read-result'

describe('read-result', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe('constructors', () => {
        it.each([
            ['readValue', readValue('x'), { status: 'read', value: 'x' }],
            ['readAbsent', readAbsent(), { status: 'absent' }],
            [
                'readFailed',
                readFailed('locked'),
                { status: 'failed', reason: 'locked' },
            ],
        ])('%s returns its exact shape', (_name, actual, expected) => {
            expect(actual).toEqual(expected)
        })

        it('keeps a read of an empty collection distinct from absent', () => {
            const result = readValue([])

            expect(result).toEqual({ status: 'read', value: [] })
            expect(result).not.toEqual(readAbsent())
        })
    })

    describe('guards', () => {
        const results = {
            read: readValue(1),
            absent: readAbsent(),
            failed: readFailed('corrupt'),
        }

        it('isRead is true only for a read', () => {
            expect(isRead(results.read)).toBe(true)
            expect(isRead(results.absent)).toBe(false)
            expect(isRead(results.failed)).toBe(false)
        })

        it('isFailed is true only for a failure', () => {
            expect(isFailed(results.read)).toBe(false)
            expect(isFailed(results.absent)).toBe(false)
            expect(isFailed(results.failed)).toBe(true)
        })
    })

    describe('matchRead', () => {
        const makeHandlers = () => ({
            read: vi.fn((value: number) => `read:${value}`),
            absent: vi.fn(() => 'absent'),
            failed: vi.fn((reason: string) => `failed:${reason}`),
        })

        it('calls only the read handler with the value', () => {
            const handlers = makeHandlers()

            const out = matchRead(readValue(5), handlers)

            expect(out).toBe('read:5')
            expect(handlers.read).toHaveBeenCalledWith(5)
            expect(handlers.absent).not.toHaveBeenCalled()
            expect(handlers.failed).not.toHaveBeenCalled()
        })

        it('calls only the absent handler', () => {
            const handlers = makeHandlers()

            const out = matchRead(readAbsent(), handlers)

            expect(out).toBe('absent')
            expect(handlers.absent).toHaveBeenCalledTimes(1)
            expect(handlers.read).not.toHaveBeenCalled()
            expect(handlers.failed).not.toHaveBeenCalled()
        })

        it('calls only the failed handler with the reason', () => {
            const handlers = makeHandlers()

            const out = matchRead(readFailed('undecryptable'), handlers)

            expect(out).toBe('failed:undecryptable')
            expect(handlers.failed).toHaveBeenCalledWith('undecryptable')
            expect(handlers.read).not.toHaveBeenCalled()
            expect(handlers.absent).not.toHaveBeenCalled()
        })
    })

    describe('unreachableRead', () => {
        it('throws a constant message that leaks nothing from the argument', () => {
            const poisoned = {
                status: 'bogus',
                value: new Uint8Array([7, 7, 7]),
            } as never

            let message = ''
            try {
                unreachableRead(poisoned)
            } catch (error) {
                message = (error as Error).message
            }

            expect(message).toBe(
                'ReadResult status is not read, absent or failed',
            )
            expect(message).not.toContain('bogus')
            expect(message).not.toContain('7,7,7')
        })
    })

    describe('treatFailedAsAbsent', () => {
        it('turns a failure into absent and logs only reason and because', () => {
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const out = treatFailedAsAbsent(
                readFailed('locked'),
                'keychain-locked-on-cold-start',
            )

            expect(out).toEqual({ status: 'absent' })
            expect(warn).toHaveBeenCalledTimes(1)
            expect(warn).toHaveBeenCalledWith(expect.any(String), {
                reason: 'locked',
                because: 'keychain-locked-on-cold-start',
            })
        })

        it.each([
            ['read', readValue('x')],
            ['absent', readAbsent()],
        ])('returns a %s result untouched and logs nothing', (_name, input) => {
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const out = treatFailedAsAbsent(input, 'irrelevant')

            expect(out).toBe(input)
            expect(warn).not.toHaveBeenCalled()
        })
    })

    describe('export surface', () => {
        it('exposes no helper that collapses failed other than treatFailedAsAbsent', () => {
            expect(Object.keys(readResultModule).sort()).toEqual([
                'isFailed',
                'isRead',
                'matchRead',
                'parseBridgedRead',
                'readAbsent',
                'readFailed',
                'readValue',
                'treatFailedAsAbsent',
                'unreachableRead',
            ])
        })
    })
})
