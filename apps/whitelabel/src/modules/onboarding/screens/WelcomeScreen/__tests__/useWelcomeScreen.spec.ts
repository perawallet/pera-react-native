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
    reset: vi.fn(),
    accept: vi.fn(),
    createWallet: vi.fn(),
    error: null as Error | null,
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ reset: mocks.reset }),
}))

vi.mock('../../../hooks/useTermsAcceptance', () => ({
    useTermsAcceptance: () => ({ accept: mocks.accept }),
}))

vi.mock('../../../hooks/useCreateWallet', () => ({
    useCreateWallet: () => ({
        createWallet: mocks.createWallet,
        isCreating: false,
        error: mocks.error,
    }),
}))

import { useWelcomeScreen } from '../useWelcomeScreen'

describe('useWelcomeScreen', () => {
    beforeEach(() => {
        mocks.error = null
        mocks.createWallet.mockResolvedValue(true)
    })

    it('accepts the terms, creates the wallet, then replaces Welcome with SetPasscode', async () => {
        const { result } = renderHook(() => useWelcomeScreen())

        await act(async () => {
            await result.current.handleCreatePress()
        })

        expect(mocks.accept.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.createWallet.mock.invocationCallOrder[0],
        )
        expect(mocks.reset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'SetPasscode' }],
        })
    })

    it('stays on Welcome when this tap did not create the wallet', async () => {
        mocks.createWallet.mockResolvedValue(false)
        mocks.error = new Error('keystore')
        const { result } = renderHook(() => useWelcomeScreen())

        await act(async () => {
            await result.current.handleCreatePress()
        })

        expect(mocks.reset).not.toHaveBeenCalled()
        expect(result.current.hasError).toBe(true)
    })
})
