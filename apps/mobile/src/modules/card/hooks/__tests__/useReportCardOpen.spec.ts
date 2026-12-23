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

import { renderHook } from '@test-utils/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearEntryPoint, setEntryPoint } from '@perawallet/wallet-core-device'

const { track } = vi.hoisted(() => ({ track: vi.fn() }))
vi.mock('@perawallet/wallet-core-device', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-device')),
    track,
}))
vi.mock('@react-navigation/native', async () => ({
    ...(await vi.importActual<object>('@react-navigation/native')),
    useFocusEffect: (await vi.importActual<typeof import('react')>('react'))
        .useEffect,
}))

import { useReportCardOpen } from '../useReportCardOpen'

describe('useReportCardOpen', () => {
    beforeEach(() => {
        clearEntryPoint()
        track.mockClear()
    })

    it('reports what opened the card once, on the first screen that shows', () => {
        setEntryPoint('card', 'account_switcher')
        renderHook(() => useReportCardOpen())
        renderHook(() => useReportCardOpen())

        expect(track.mock.calls).toEqual([
            ['card_open', { entry_point: 'account_switcher' }],
        ])
    })

    it('drops an entry point recorded while the card already had focus', () => {
        const { unmount } = renderHook(() => useReportCardOpen())
        setEntryPoint('card', 'account_switcher')
        unmount()
        renderHook(() => useReportCardOpen())

        expect(track).not.toHaveBeenCalled()
    })

    it('stays silent when nothing recorded an entry point', () => {
        renderHook(() => useReportCardOpen())

        expect(track).not.toHaveBeenCalled()
    })
})
