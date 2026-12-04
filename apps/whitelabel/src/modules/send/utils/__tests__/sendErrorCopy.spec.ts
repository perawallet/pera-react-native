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

import { describe, expect, it, vi } from 'vitest'
import { describeNodeError } from '@perawallet/wallet-core-shared'

const mocks = vi.hoisted(() => {
    class SubmissionError extends Error {
        readonly nodeError = new Error('node')
        constructor(readonly classification: string) {
            super(classification)
        }
    }
    return { SubmissionError }
})

vi.mock('@perawallet/wallet-core-signing', () => ({
    SubmissionError: mocks.SubmissionError,
}))

import { sendErrorCopyOf } from '../sendErrorCopy'

describe('sendErrorCopyOf', () => {
    it("tells the user an unopted recipient can't receive the asset yet", () => {
        vi.mocked(describeNodeError).mockReturnValue({
            titleKey: 'errors.algod.missing_opt_in.title',
            bodyKey: 'errors.algod.missing_opt_in.body',
            params: { assetId: 31_566_704n },
        } as never)

        expect(
            sendErrorCopyOf(new mocks.SubmissionError('rejected-by-node')),
        ).toEqual({
            title: 'send.errors.not_opted_in_title',
            body: 'send.errors.not_opted_in_body',
        })
    })

    it("keeps the node's own copy for other rejections, with bigint params as text", () => {
        vi.mocked(describeNodeError).mockReturnValue({
            titleKey: 'errors.algod.overspend.title',
            bodyKey: 'errors.algod.overspend.body',
            params: { required: 100_000n },
        } as never)

        expect(sendErrorCopyOf(new Error('overspend'))).toEqual({
            title: 'errors.algod.overspend.title',
            body: 'errors.algod.overspend.body',
            params: { required: '100000' },
        })
    })

    it('never calls an unknown outcome a failure', () => {
        expect(
            sendErrorCopyOf(new mocks.SubmissionError('unknown-outcome')),
        ).toEqual({
            title: 'send.errors.unknown_outcome_title',
            body: 'send.errors.unknown_outcome_body',
        })
    })
})
