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
import { useUndeliveredReplyStore } from '../useUndeliveredReplyStore'

const first = { id: 'a', kind: 'signature' as const, reviewSheetId: 'r1' }
const second = { id: 'b', kind: 'paymentSent' as const }

describe('useUndeliveredReplyStore', () => {
    beforeEach(() => {
        useUndeliveredReplyStore.getState().clearNotices()
    })

    it('queues notices in the order they are added', () => {
        useUndeliveredReplyStore.getState().addNotice(first)
        useUndeliveredReplyStore.getState().addNotice(second)

        expect(useUndeliveredReplyStore.getState().notices).toEqual([
            first,
            second,
        ])
    })

    it('removes one notice by id', () => {
        useUndeliveredReplyStore.getState().addNotice(first)
        useUndeliveredReplyStore.getState().addNotice(second)

        useUndeliveredReplyStore.getState().removeNotice('a')

        expect(useUndeliveredReplyStore.getState().notices).toEqual([second])
    })

    it('clears every notice', () => {
        useUndeliveredReplyStore.getState().addNotice(first)

        useUndeliveredReplyStore.getState().clearNotices()

        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
    })
})
