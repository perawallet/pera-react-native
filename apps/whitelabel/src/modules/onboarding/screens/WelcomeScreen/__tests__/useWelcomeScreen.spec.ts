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
import { getAllAccounts } from '@perawallet/wallet-core-accounts'

type SettingsState = {
    preferences: Record<string, string>
    setPreference: (key: string, value: string) => void
}

const mocks = vi.hoisted(() => ({
    reset: vi.fn(),
    createWallet: vi.fn(),
    error: null as Error | null,
}))

// A live store, so a wipe inside createWallet clears what was stored before it.
const settingsStore = vi.hoisted(() => ({
    current: null as unknown as {
        getState: () => { preferences: Record<string, string> }
        setState: (state: { preferences: Record<string, string> }) => void
    },
}))

vi.mock('@perawallet/wallet-core-settings', async () => {
    const { create } = await import('zustand')
    const store = create<SettingsState>()(set => ({
        preferences: {},
        setPreference: (key, value) =>
            set(state => ({
                preferences: { ...state.preferences, [key]: value },
            })),
    }))
    settingsStore.current = store
    return { useSettingsStore: store }
})

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ reset: mocks.reset }),
}))

vi.mock('../../../hooks/useCreateWallet', () => ({
    useCreateWallet: () => ({
        createWallet: mocks.createWallet,
        isCreating: false,
        error: mocks.error,
    }),
}))

import { brand } from '../../../../../brand'
import {
    ACCEPTED_TERMS_VERSION_KEY,
    useTermsAcceptance,
} from '../../../hooks/useTermsAcceptance'
import { useWelcomeScreen } from '../useWelcomeScreen'

describe('useWelcomeScreen', () => {
    beforeEach(() => {
        mocks.error = null
        mocks.createWallet.mockResolvedValue(true)
        vi.mocked(getAllAccounts).mockReturnValue([])
        settingsStore.current.setState({ preferences: {} })
    })

    it('creates the wallet, then replaces Welcome with SetPasscode', async () => {
        const { result } = renderHook(() => useWelcomeScreen())

        await act(async () => {
            await result.current.handleCreatePress()
        })

        expect(mocks.reset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'SetPasscode' }],
        })
    })

    it('keeps the accepted terms when Create resumes a pending wipe', async () => {
        mocks.createWallet.mockImplementation(async () => {
            settingsStore.current.setState({ preferences: {} })
            return true
        })
        const { result } = renderHook(() => ({
            screen: useWelcomeScreen(),
            terms: useTermsAcceptance(),
        }))

        await act(async () => {
            await result.current.screen.handleCreatePress()
        })

        expect(
            settingsStore.current.getState().preferences[
                ACCEPTED_TERMS_VERSION_KEY
            ],
        ).toBe(brand.termsVersion)
        expect(result.current.terms.needsAcceptance).toBe(false)
    })

    it('stays on Welcome and records nothing when this tap did not create the wallet', async () => {
        mocks.createWallet.mockResolvedValue(false)
        mocks.error = new Error('keystore')
        const { result } = renderHook(() => useWelcomeScreen())

        await act(async () => {
            await result.current.handleCreatePress()
        })

        expect(mocks.reset).not.toHaveBeenCalled()
        expect(settingsStore.current.getState().preferences).toEqual({})
        expect(result.current.hasError).toBe(true)
    })

    it('moves on to SetPasscode when creation failed after the account was saved', async () => {
        mocks.createWallet.mockResolvedValue(false)
        mocks.error = new Error('select failed')
        vi.mocked(getAllAccounts).mockReturnValue([
            { id: 'account-1' },
        ] as never)
        const { result } = renderHook(() => useWelcomeScreen())

        await act(async () => {
            await result.current.handleCreatePress()
        })

        expect(mocks.reset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'SetPasscode' }],
        })
    })
})
