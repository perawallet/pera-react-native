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

import { beforeEach, describe, expect, it } from 'vitest'
import { useUndeliveredReplyStore } from '../../hooks/useUndeliveredReplyStore'
import { createUndeliveredReplyReporter } from '../undeliveredReplyReporter'

const notices = () => useUndeliveredReplyStore.getState().notices

describe('createUndeliveredReplyReporter', () => {
    beforeEach(() => {
        useUndeliveredReplyStore.getState().clearNotices()
    })

    it('adds nothing for a delivered reply', async () => {
        const report = createUndeliveredReplyReporter()

        await report('signature', Promise.resolve(true))

        expect(notices()).toEqual([])
    })

    it.each([
        ['undelivered', () => Promise.resolve(false)],
        ['failed', () => Promise.reject(new Error('no webview'))],
    ])('adds a notice for an %s reply', async (_name, delivered) => {
        const report = createUndeliveredReplyReporter()

        await report('paymentSent', delivered(), 'review-1')

        expect(notices()).toEqual([
            {
                id: expect.any(String),
                kind: 'paymentSent',
                reviewSheetId: 'review-1',
            },
        ])
    })

    it.each([true, false])(
        'ignores a second report once the first settled as delivered: %s',
        async wasDelivered => {
            const report = createUndeliveredReplyReporter()
            await report('paymentFailed', Promise.resolve(wasDelivered))
            const before = notices()

            await report('paymentFailed', Promise.resolve(false))

            expect(notices()).toEqual(before)
        },
    )

    it('keeps one notice per request, not one for all of them', async () => {
        await createUndeliveredReplyReporter()(
            'signature',
            Promise.resolve(false),
        )
        await createUndeliveredReplyReporter()(
            'signature',
            Promise.resolve(false),
        )

        expect(notices()).toHaveLength(2)
    })
})
