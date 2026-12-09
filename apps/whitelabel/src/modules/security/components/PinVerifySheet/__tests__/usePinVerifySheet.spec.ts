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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePinVerificationStore } from '../../../hooks/usePinVerificationStore'
import { usePinVerifySheet } from '../usePinVerifySheet'

const request = () => {
    let promise: Promise<boolean> = Promise.resolve(false)
    act(() => {
        promise = usePinVerificationStore.getState().request()
    })
    return promise
}

const track = (promise: Promise<boolean>) => {
    const onSettled = vi.fn()
    void promise.then(onSettled)
    return onSettled
}

const flush = () => act(async () => {})

describe('usePinVerifySheet', () => {
    beforeEach(() => {
        usePinVerificationStore.getState().resetState()
    })

    it('keeps the content mounted and answers the caller only once the sheet has closed', async () => {
        const { result } = renderHook(() => usePinVerifySheet())
        const onSettled = track(request())
        const contentId = result.current.contentId
        expect(contentId).not.toBeNull()

        act(() => result.current.handleVerified())
        await flush()

        expect(result.current.isOpen).toBe(false)
        expect(result.current.contentId).toBe(contentId)
        expect(onSettled).not.toHaveBeenCalled()

        act(() => result.current.handleDismissed())
        await flush()

        expect(result.current.contentId).toBeNull()
        expect(onSettled).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('answers a cancel once the sheet has closed', async () => {
        const { result } = renderHook(() => usePinVerifySheet())
        const onSettled = track(request())

        act(() => result.current.handleCancel())
        act(() => result.current.handleDismissed())
        await flush()

        expect(onSettled).toHaveBeenCalledExactlyOnceWith(false)
    })

    it('does not let the previous dismissal deny a request made while it was closing', async () => {
        const { result } = renderHook(() => usePinVerifySheet())
        const onFirst = track(request())
        act(() => result.current.handleVerified())

        const onSecond = track(request())
        const secondId = result.current.contentId
        act(() => result.current.handleDismissed())
        await flush()

        expect(onFirst).toHaveBeenCalledExactlyOnceWith(true)
        expect(onSecond).not.toHaveBeenCalled()
        expect(result.current.isOpen).toBe(true)
        expect(result.current.contentId).toBe(secondId)

        act(() => result.current.handleVerified())
        act(() => result.current.handleDismissed())
        await flush()

        expect(onSecond).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('fails a pending request when the host unmounts', async () => {
        const { unmount } = renderHook(() => usePinVerifySheet())
        const onSettled = track(request())

        unmount()
        await flush()

        expect(onSettled).toHaveBeenCalledExactlyOnceWith(false)
    })
})
