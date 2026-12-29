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

const mocks = vi.hoisted(() => {
    const hydratable = () => ({
        hasHydrated: vi.fn(() => true),
        onFinishHydration: vi.fn(() => () => {}),
    })
    return {
        settleLegacyCardSession: vi.fn(),
        card: hydratable(),
        session: hydratable(),
        device: hydratable(),
        network: hydratable(),
        ids: { live: null as string | null, developer: null as string | null },
        mode: 'live',
    }
})

vi.mock('@perawallet/wallet-core-card', () => ({
    settleLegacyCardSession: mocks.settleLegacyCardSession,
    useCardStore: { persist: mocks.card },
    useCardSessionStore: { persist: mocks.session },
}))
vi.mock('@perawallet/wallet-core-device', () => ({
    useDeviceStore: { persist: mocks.device, getState: () => ({}) },
    deviceIdForDeployment: (_state: unknown, mode: 'live' | 'developer') =>
        mocks.ids[mode],
}))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useNetworkStore: {
        persist: mocks.network,
        getState: () => ({ mode: mocks.mode }),
    },
}))

import { settleCardSession } from '../settleCardSession'

const stores = () => [mocks.card, mocks.session, mocks.device, mocks.network]

describe('settleCardSession', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        stores().forEach(store => store.hasHydrated.mockReturnValue(true))
        mocks.ids = { live: null, developer: null }
        mocks.mode = 'live'
    })

    it.each([
        {
            device: { live: 'a', developer: null },
            mode: 'live',
            evidence: { hasUsedMainnet: true, hasUsedTestNetwork: false },
        },
        {
            device: { live: 'a', developer: 'b' },
            mode: 'live',
            evidence: { hasUsedMainnet: true, hasUsedTestNetwork: true },
        },
        {
            device: { live: null, developer: null },
            mode: 'developer',
            evidence: { hasUsedMainnet: false, hasUsedTestNetwork: true },
        },
    ])(
        'reports $evidence for $device in $mode mode',
        async ({ device, mode, evidence }) => {
            mocks.ids = device
            mocks.mode = mode

            await settleCardSession()

            expect(
                mocks.settleLegacyCardSession,
            ).toHaveBeenCalledExactlyOnceWith(evidence)
        },
    )

    it.each([0, 1, 2, 3])(
        'passes no evidence when store %i never hydrates',
        async index => {
            vi.useFakeTimers()
            stores()[index].hasHydrated.mockReturnValue(false)

            const settled = settleCardSession()
            await vi.runAllTimersAsync()
            await settled

            expect(
                mocks.settleLegacyCardSession,
            ).toHaveBeenCalledExactlyOnceWith(null)
            vi.useRealTimers()
        },
    )
})
