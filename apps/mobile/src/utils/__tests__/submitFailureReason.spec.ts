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
import { ProposalOutcomeUnknownError } from '@perawallet/wallet-core-multisig'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import { AppError } from '@perawallet/wallet-core-shared'
import { submitFailureReasonOf } from '../submitFailureReason'

const nodeError = (reportCode?: string) =>
    Object.assign(new AppError('TX1 from ADDR', { reportCode }), { code: 'x' })

describe('submitFailureReasonOf', () => {
    it.each([
        ['cancelled', new UserRejectedSigningError()],
        [
            'unconfirmed',
            new SubmissionError(
                ['TX1'],
                'unknown-outcome',
                nodeError('evm.timeout'),
            ),
        ],
        ['unconfirmed', new ProposalOutcomeUnknownError()],
        [
            'rejected',
            new SubmissionError(['TX1'], 'rejected-by-node', nodeError()),
        ],
        [
            'insufficient_balance',
            new SubmissionError(
                ['TX1'],
                'rejected-by-node',
                nodeError('evm.insufficient_funds'),
            ),
        ],
        ['network', nodeError('evm.network_unreachable')],
        ['unknown', new Error('TX1')],
    ])('answers %s', (reason, error) => {
        expect(submitFailureReasonOf(error)).toBe(reason)
    })
})
