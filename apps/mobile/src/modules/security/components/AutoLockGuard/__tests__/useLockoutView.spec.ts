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

import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useLockoutView } from '../useLockoutView'

vi.mock('@perawallet/wallet-core-migrate', () => ({
    useUnimportedLegacyAccountsQuery: () => ({
        mayHaveUnimportedAccounts: false,
    }),
}))

describe('useLockoutView', () => {
    it('does not reset anything when the reset is only requested', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())

        expect(result.current.isConfirmingReset).toBe(true)
        expect(onResetData).not.toHaveBeenCalled()
    })

    it('resets once the reset has been requested and confirmed', async () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())
        await act(() => result.current.confirmReset())

        expect(onResetData).toHaveBeenCalledOnce()
    })

    it('ignores a confirmation that was never requested', async () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        await act(() => result.current.confirmReset())

        expect(onResetData).not.toHaveBeenCalled()
    })

    it('ignores a confirmation in the same frame as cancel', async () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))
        act(() => result.current.requestReset())
        const { confirmReset } = result.current

        await act(async () => {
            result.current.cancelReset()
            await confirmReset()
        })

        expect(onResetData).not.toHaveBeenCalled()
    })

    it('leaves the data alone and returns to the lockout view on cancel', () => {
        const onResetData = vi.fn()
        const { result } = renderHook(() => useLockoutView({ onResetData }))

        act(() => result.current.requestReset())
        act(() => result.current.cancelReset())

        expect(result.current.isConfirmingReset).toBe(false)
        expect(onResetData).not.toHaveBeenCalled()
    })

    describe('while the reset is running', () => {
        const startReset = async (onResetData: () => Promise<void>) => {
            const hook = renderHook(() => useLockoutView({ onResetData }))
            act(() => hook.result.current.requestReset())
            await act(async () => {
                void hook.result.current.confirmReset()
            })
            return hook
        }

        it('flags the reset as running until it settles', async () => {
            let finish: () => void = () => {}
            const { result } = await startReset(
                () => new Promise<void>(resolve => (finish = resolve)),
            )

            expect(result.current.isResetting).toBe(true)

            await act(async () => finish())

            expect(result.current.isResetting).toBe(false)
        })

        it('does not start a second reset on another confirmation', async () => {
            const onResetData = vi.fn(() => new Promise<void>(() => {}))
            const { result } = await startReset(onResetData)

            await act(async () => {
                void result.current.confirmReset()
            })

            expect(onResetData).toHaveBeenCalledOnce()
        })

        it('stays on the confirmation when cancel is pressed', async () => {
            const { result } = await startReset(
                () => new Promise<void>(() => {}),
            )

            act(() => result.current.cancelReset())

            expect(result.current.isConfirmingReset).toBe(true)
        })

        it('clears the running flag and accepts another confirmation when onResetData rejects', async () => {
            const onResetData = vi
                .fn<() => Promise<void>>()
                .mockRejectedValueOnce(new Error('wipe failed'))
                .mockResolvedValue(undefined)
            const { result } = await startReset(onResetData)

            expect(result.current.isResetting).toBe(false)
            expect(result.current.isConfirmingReset).toBe(true)

            await act(() => result.current.confirmReset())

            expect(onResetData).toHaveBeenCalledTimes(2)
        })
    })
})
