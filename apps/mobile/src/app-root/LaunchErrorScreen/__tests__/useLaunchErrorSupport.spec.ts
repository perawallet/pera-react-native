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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { Linking } from 'react-native'
import { config } from '@perawallet/wallet-core-config'
import { useLaunchErrorSupport } from '../useLaunchErrorSupport'

describe('useLaunchErrorSupport', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
    })

    it('opens the configured support url without flagging a failure', async () => {
        const { result } = renderHook(() => useLaunchErrorSupport())

        act(() => result.current.openSupport())

        expect(Linking.openURL).toHaveBeenCalledWith(config.supportBaseUrl)
        await act(async () => {
            await Promise.resolve()
        })
        expect(result.current.hasOpenFailed).toBe(false)
    })

    it('clears the failure flag at the start of the next attempt', async () => {
        vi.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no'))
        const { result } = renderHook(() => useLaunchErrorSupport())
        act(() => result.current.openSupport())
        await waitFor(() => expect(result.current.hasOpenFailed).toBe(true))

        vi.spyOn(Linking, 'openURL').mockImplementation(
            () => new Promise(() => undefined),
        )
        act(() => result.current.openSupport())

        expect(result.current.hasOpenFailed).toBe(false)
    })

    it('flags a failure when the url cannot be opened', async () => {
        vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'))
        const { result } = renderHook(() => useLaunchErrorSupport())

        act(() => result.current.openSupport())

        await waitFor(() => expect(result.current.hasOpenFailed).toBe(true))
    })
})
