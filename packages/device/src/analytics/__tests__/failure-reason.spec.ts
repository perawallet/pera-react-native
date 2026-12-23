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
    AppError,
    NoConnectionError,
    PeraServiceUnavailableError,
} from '@perawallet/wallet-core-shared'
import { failureReasonOf } from '../failure-reason'

describe('failureReasonOf', () => {
    it('tells a lost connection from an unknown failure', () => {
        expect(failureReasonOf(new NoConnectionError())).toBe('network')
        expect(failureReasonOf(new TypeError('Failed to fetch'))).toBe(
            'network',
        )
        expect(failureReasonOf(new Error('secret words'))).toBe('unknown')
        expect(failureReasonOf(undefined)).toBe('unknown')
    })

    it('reports a service that is down as a server failure', () => {
        expect(
            failureReasonOf(
                Object.create(PeraServiceUnavailableError.prototype),
            ),
        ).toBe('server')
    })

    it.each([
        ['evm.network_unreachable', 'network'],
        ['evm.timeout', 'network'],
        ['evm.rate_limited', 'server'],
        ['evm.insufficient_funds', 'insufficient_balance'],
        ['evm.reverted', 'unknown'],
    ])('reads the chain code %s as %s', (reportCode, reason) => {
        const chainError = new AppError('0xabc has no funds', { reportCode })

        expect(failureReasonOf(new AppError('wrapped', {}, chainError))).toBe(
            reason,
        )
    })
})
