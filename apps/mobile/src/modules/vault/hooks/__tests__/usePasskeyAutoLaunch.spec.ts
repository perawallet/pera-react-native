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

const mocks = vi.hoisted(() => ({
    isPasskeyUnlockSupported: vi.fn(),
    isPasskeyUnlockEnabled: vi.fn(),
}))
vi.mock('@perawallet/wallet-extension-vault-chrome', () => mocks)

import { usePasskeyAutoLaunch } from '../usePasskeyAutoLaunch.web'

type Params = Parameters<typeof usePasskeyAutoLaunch>[0]

const launch = vi.fn(async () => {})
const READY: Params = {
    isLockoutChecked: true,
    lockoutSeconds: 0,
    isSubmitting: false,
    isPasskeyPending: false,
    launch,
}

const renderAutoLaunch = async (initialProps: Params) => {
    const view = renderHook((params: Params) => usePasskeyAutoLaunch(params), {
        initialProps,
    })
    await act(async () => {})
    return view
}

describe('usePasskeyAutoLaunch', () => {
    beforeEach(() => {
        mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
        mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
    })

    it('launches once when a passkey is available', async () => {
        const { result, rerender } = await renderAutoLaunch(READY)
        rerender({ ...READY, launch: async () => launch() })

        expect(result.current.canUsePasskey).toBe(true)
        expect(launch).toHaveBeenCalledOnce()
    })

    it.each([
        ['support', mocks.isPasskeyUnlockSupported],
        ['an enrolled passkey', mocks.isPasskeyUnlockEnabled],
    ])('never launches without %s', async (_, probe) => {
        probe.mockResolvedValue(false)
        const { result } = await renderAutoLaunch(READY)

        expect(result.current.canUsePasskey).toBe(false)
        expect(launch).not.toHaveBeenCalled()
    })

    it('waits for the lockout to be read', async () => {
        const { rerender } = await renderAutoLaunch({
            ...READY,
            isLockoutChecked: false,
        })
        expect(launch).not.toHaveBeenCalled()

        rerender(READY)

        expect(launch).toHaveBeenCalledOnce()
    })

    it('does not launch once a lockout seen at the start ends', async () => {
        const { rerender } = await renderAutoLaunch({
            ...READY,
            lockoutSeconds: 30,
        })

        rerender(READY)

        expect(launch).not.toHaveBeenCalled()
    })

    it('does not follow a manual attempt with a second prompt', async () => {
        const waiting = { ...READY, isLockoutChecked: false }
        const { rerender } = await renderAutoLaunch({
            ...waiting,
            isPasskeyPending: true,
        })
        rerender(waiting)

        rerender(READY)

        expect(launch).not.toHaveBeenCalled()
    })
})
