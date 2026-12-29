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

import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { ConfirmActionContentProps } from '@components/ConfirmActionContent'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import {
    useUndeliveredReplyStore,
    type UndeliveredReply,
    type UndeliveredReplyKind,
} from '../../../hooks/useUndeliveredReplyStore'
import { useUndeliveredReplyNotice } from '../useUndeliveredReplyNotice'

vi.mock('@hooks/useLanguage')

const sheets = () => useBottomSheetStore.getState()
const sheetIds = () => sheets().requests.map(request => request.id)

const contentOf = (id: string): ConfirmActionContentProps => {
    const sheet = sheets().requests.find(request => request.id === id)
    return (sheet!.contents as ReactElement<ConfirmActionContentProps>).props
}

const notify = (notice: Partial<UndeliveredReply> = {}) =>
    act(() => {
        useUndeliveredReplyStore
            .getState()
            .addNotice({ id: 'first', kind: 'signature', ...notice })
    })

const openSheet = (id: string) =>
    act(() => {
        void sheets().request({ id, contents: null })
    })

const closeSheet = (id: string) =>
    act(() => {
        sheets().dismiss(id)
        sheets().remove(id)
    })

const mountHost = () => act(() => sheets().registerBottomSheetHost())

const NOTICE = 'undelivered-reply-first'

describe('useUndeliveredReplyNotice', () => {
    beforeEach(() => {
        sheets().resetState()
        useUndeliveredReplyStore.getState().clearNotices()
    })

    it('opens nothing without a notice', () => {
        mountHost()

        renderHook(() => useUndeliveredReplyNotice())

        expect(sheetIds()).toEqual([])
    })

    it('opens a sheet that only its button closes', () => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())

        notify()

        expect(sheetIds()).toEqual([NOTICE])
        expect(sheets().requests[0].options).toMatchObject({
            enablePanDownToClose: false,
            enableCloseOnBackdropPress: false,
        })
        expect(contentOf(NOTICE)).toMatchObject({
            icon: 'warning',
            confirmLabel: 'common.done',
            testID: 'undelivered-reply-notice',
            confirmTestID: 'undelivered-reply-done',
        })
    })

    it.each<[UndeliveredReplyKind, string, string]>([
        ['signature', 'signature_title', 'signature_body'],
        ['transactionSent', 'transaction_sent_title', 'transaction_sent_body'],
        ['transactionUnknown', 'signature_title', 'transaction_unknown_body'],
        ['paymentSent', 'payment_sent_title', 'payment_sent_body'],
        ['paymentFailed', 'gift_card_gone_title', 'payment_failed_body'],
        ['paymentUnknown', 'gift_card_gone_title', 'payment_unknown_body'],
    ])('words a %s notice', (kind, title, body) => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())

        notify({ kind })

        expect(contentOf(NOTICE)).toMatchObject({
            title: `common.webview.undelivered.${title}`,
            message: `common.webview.undelivered.${body}`,
        })
    })

    it('waits for a sheet host', () => {
        renderHook(() => useUndeliveredReplyNotice())
        notify()
        expect(sheetIds()).toEqual([])

        mountHost()

        expect(sheetIds()).toEqual([NOTICE])
    })

    it('waits for the review sheet to leave', () => {
        mountHost()
        openSheet('review-1')
        renderHook(() => useUndeliveredReplyNotice())

        notify({ reviewSheetId: 'review-1' })
        expect(sheetIds()).toEqual(['review-1'])
        closeSheet('review-1')

        expect(sheetIds()).toEqual([NOTICE])
    })

    it('opens over a sheet that is not the review', () => {
        mountHost()
        openSheet('processing')
        renderHook(() => useUndeliveredReplyNotice())

        notify({ reviewSheetId: 'review-1' })

        expect(sheetIds()).toEqual(['processing', NOTICE])
    })

    it('waits while another sheet is being dismissed', () => {
        mountHost()
        openSheet('webview')
        renderHook(() => useUndeliveredReplyNotice())
        act(() => sheets().dismiss('webview'))

        notify()
        expect(sheetIds()).toEqual(['webview'])
        act(() => sheets().remove('webview'))

        expect(sheetIds()).toEqual([NOTICE])
    })

    it('opens again after the sheet goes away some other way', () => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())
        notify()

        closeSheet(NOTICE)

        expect(sheetIds()).toEqual([NOTICE])
        expect(sheets().requests[0].isVisible).toBe(true)
    })

    it('opens again once a torn down host is back', () => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())
        notify()

        act(() => sheets().unregisterBottomSheetHost())
        expect(sheetIds()).toEqual([])
        mountHost()

        expect(sheetIds()).toEqual([NOTICE])
    })

    it('adds no second sheet when remounted while open', () => {
        mountHost()
        const first = renderHook(() => useUndeliveredReplyNotice())
        notify()

        first.unmount()
        renderHook(() => useUndeliveredReplyNotice())

        expect(sheetIds()).toEqual([NOTICE])
        expect(sheets().requests[0].isVisible).toBe(true)
    })

    it('drops the notice and closes the sheet from the button', () => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())
        notify()

        act(() => contentOf(NOTICE).onConfirm?.())

        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
        expect(sheets().requests[0].isVisible).toBe(false)
        act(() => sheets().remove(NOTICE))
        expect(sheetIds()).toEqual([])
    })

    it('opens two notices in turn', () => {
        mountHost()
        renderHook(() => useUndeliveredReplyNotice())
        notify()
        notify({ id: 'second', kind: 'paymentSent' })
        expect(sheetIds()).toEqual([NOTICE])

        act(() => contentOf(NOTICE).onConfirm?.())
        expect(sheetIds()).toEqual([NOTICE])
        act(() => sheets().remove(NOTICE))

        expect(sheetIds()).toEqual(['undelivered-reply-second'])
    })
})
