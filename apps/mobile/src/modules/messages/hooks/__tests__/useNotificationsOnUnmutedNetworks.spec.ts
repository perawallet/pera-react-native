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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import type { PeraNotification } from '@perawallet/wallet-core-messages'
import { useNotificationsOnUnmutedNetworks } from '../useNotificationsOnUnmutedNetworks'

const mocks = vi.hoisted(() => ({
    listed: ['algorand', 'ethereum', 'base'] as string[],
    chainOf: new Map<string, string>(),
}))

vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<object>()),
    useChainsDeviceCanMute: () => mocks.listed,
}))

vi.mock('../../utils/notificationChainOf', () => ({
    notificationChainOf: (notification: PeraNotification) =>
        mocks.chainOf.get(notification.id),
}))

const row = (id: string, chainId?: string): PeraNotification => {
    if (chainId) mocks.chainOf.set(id, chainId)
    return { id } as PeraNotification
}

describe('useNotificationsOnUnmutedNetworks', () => {
    beforeEach(() => {
        mocks.listed = ['algorand', 'ethereum', 'base']
        mocks.chainOf.clear()
        useDeviceStore.getState().resetState()
    })

    it('returns the same array while nothing is muted', () => {
        const rows = [row('1', 'base'), row('2', 'ethereum')]

        const { result } = renderHook(() =>
            useNotificationsOnUnmutedNetworks(rows),
        )

        expect(result.current).toBe(rows)
    })

    it('hides the rows of a muted network and shows them again once it is unmuted', () => {
        const rows = [row('1', 'base'), row('2', 'ethereum')]
        const { result } = renderHook(() =>
            useNotificationsOnUnmutedNetworks(rows),
        )

        act(() => useDeviceStore.getState().setChainMuted('base', true))
        expect(result.current.map(({ id }) => id)).toEqual(['2'])

        act(() => useDeviceStore.getState().setChainMuted('base', false))
        expect(result.current.map(({ id }) => id)).toEqual(['1', '2'])
    })

    it('keeps the rows of a muted network whose switch is not listed', () => {
        mocks.listed = ['algorand']
        const rows = [row('1', 'base')]
        useDeviceStore.getState().setChainMuted('base', true)

        const { result } = renderHook(() =>
            useNotificationsOnUnmutedNetworks(rows),
        )

        expect(result.current).toBe(rows)
    })

    it('keeps rows that name no network', () => {
        const rows = [row('1'), row('2', 'base')]
        useDeviceStore.getState().setChainMuted('base', true)

        const { result } = renderHook(() =>
            useNotificationsOnUnmutedNetworks(rows),
        )

        expect(result.current.map(({ id }) => id)).toEqual(['1'])
    })
})
