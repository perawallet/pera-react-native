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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createChromeFake } from '@perawallet/wallet-extension-platform-chrome/test-utils'
import { logger } from '@perawallet/wallet-core-shared'
import type { IntegrityLastFailure } from '../access-state'
import { reportEnrolFailureOnce } from '../enrol-failure-report'

const failure = (
    overrides: Partial<IntegrityLastFailure> = {},
): IntegrityLastFailure => ({
    phase: 'enrol',
    code: 'TURNSTILE_ERROR',
    detail: '600010',
    at: 1_000,
    isTransport: false,
    ...overrides,
})

describe('reportEnrolFailureOnce', () => {
    let error: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
        globalThis.chrome = createChromeFake().chrome
        error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    })

    afterEach(() => {
        error.mockRestore()
    })

    it('reports a failure once across pages, with its reason as the message Sentry keeps', async () => {
        await reportEnrolFailureOnce(failure())
        await reportEnrolFailureOnce(failure())

        expect(error).toHaveBeenCalledTimes(1)
        expect(error).toHaveBeenCalledWith(
            'Web integrity enrolment failed',
            expect.objectContaining({
                error: expect.objectContaining({
                    message: 'TURNSTILE_ERROR 600010',
                }),
            }),
        )
    })

    it('reports a failure once when two pages see it at the same moment', async () => {
        await Promise.all([
            reportEnrolFailureOnce(failure()),
            reportEnrolFailureOnce(failure()),
        ])

        expect(error).toHaveBeenCalledTimes(1)
    })

    it('reports a later failure after an earlier one', async () => {
        await reportEnrolFailureOnce(failure())
        await reportEnrolFailureOnce(failure({ at: 2_000, detail: 'timeout' }))

        expect(error).toHaveBeenCalledTimes(2)
    })

    it.each([
        ['a mint failure', failure({ phase: 'mint' })],
        ['a closed check tab', failure({ detail: 'tab-closed' })],
        ['a dismissed check', failure({ detail: 'dismissed' })],
        ['no failure', null],
    ])('reports nothing for %s', async (_case, lastFailure) => {
        await reportEnrolFailureOnce(lastFailure)

        expect(error).not.toHaveBeenCalled()
    })
})
