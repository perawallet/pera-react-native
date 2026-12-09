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

import { describe, expectTypeOf, it } from 'vitest'
import {
    isFailed,
    isRead,
    matchRead,
    parseBridgedRead,
    readAbsent,
    readFailed,
    readValue,
    treatFailedAsAbsent,
    unreachableRead,
    type ReadFailureReason,
    type ReadResult,
} from '../../index'

declare const bytesResult: ReadResult<Uint8Array>

describe('ReadResult types', () => {
    it('is not assignable to the bare value', () => {
        expectTypeOf<ReadResult<readonly string[]>>().not.toExtend<
            readonly string[]
        >()
        expectTypeOf<ReadResult<Uint8Array>>().not.toExtend<Uint8Array>()
    })

    it('requires narrowing before the value is reachable', () => {
        // @ts-expect-error value does not exist on absent or failed
        void bytesResult.value

        if (isRead(bytesResult)) {
            expectTypeOf(bytesResult.value).toEqualTypeOf<Uint8Array>()
        }
    })

    it('requires a because to collapse a failure', () => {
        // @ts-expect-error because is required
        treatFailedAsAbsent(bytesResult)

        expectTypeOf(
            treatFailedAsAbsent(bytesResult, 'reason-code'),
        ).toEqualTypeOf<ReadResult<Uint8Array>>()
    })

    it('rejects a switch that skips a status', () => {
        const incomplete = (result: ReadResult<Uint8Array>) => {
            switch (result.status) {
                case 'read':
                    return 'read'
                case 'absent':
                    return 'absent'
                default:
                    // @ts-expect-error failed is not handled
                    return unreachableRead(result)
            }
        }

        const complete = (result: ReadResult<Uint8Array>) => {
            switch (result.status) {
                case 'read':
                    return 'read'
                case 'absent':
                    return 'absent'
                case 'failed':
                    return 'failed'
                default:
                    return unreachableRead(result)
            }
        }

        expectTypeOf(incomplete).toBeFunction()
        expectTypeOf(complete).toBeFunction()
    })

    it('requires every handler in matchRead', () => {
        const withoutFailed = () =>
            // @ts-expect-error failed handler is missing
            matchRead(bytesResult, { read: () => 1, absent: () => 1 })

        expectTypeOf(withoutFailed).toBeFunction()
    })

    it('lets absent and failed stand in for any ReadResult', () => {
        expectTypeOf(readAbsent()).toExtend<ReadResult<Uint8Array>>()
        expectTypeOf(readFailed('locked')).toExtend<
            ReadResult<readonly string[]>
        >()
    })

    it('reaches every name through the package index', () => {
        expectTypeOf(readValue([] as string[])).toEqualTypeOf<
            ReadResult<string[]>
        >()
        expectTypeOf(isFailed).toBeFunction()
        expectTypeOf(parseBridgedRead).toBeFunction()
        expectTypeOf<ReadFailureReason>().toEqualTypeOf<
            'locked' | 'corrupt' | 'undecryptable' | 'unavailable' | 'unknown'
        >()
    })
})
