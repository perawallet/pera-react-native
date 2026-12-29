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

import { afterEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { suspendWebViews, useWebViewSuspension } from '../webViewSuspension'

describe('suspendWebViews', () => {
    let resume: () => void = () => {}

    afterEach(() => {
        act(() => resume())
    })

    it('resolves at once when no web view is mounted', async () => {
        resume = await suspendWebViews()

        const { result } = renderHook(() => useWebViewSuspension())

        expect(result.current).toBe(true)
    })

    it('resolves only once React has unmounted the web view', async () => {
        renderHook(() => useWebViewSuspension())
        let isSettled = false

        const suspended = suspendWebViews().then(done => {
            isSettled = true
            return done
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(isSettled).toBe(false)

        await act(async () => {})
        resume = await suspended
        expect(isSettled).toBe(true)
    })

    it('lets web views mount again once resumed', async () => {
        const { result } = renderHook(() => useWebViewSuspension())
        await act(async () => {
            resume = await suspendWebViews()
        })

        act(() => resume())

        expect(result.current).toBe(false)
    })
})
