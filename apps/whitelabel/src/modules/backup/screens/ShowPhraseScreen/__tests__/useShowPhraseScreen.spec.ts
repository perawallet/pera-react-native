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

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSelectedAccount } from '@perawallet/wallet-core-accounts'

// Hand-driven focus: the native stack keeps ShowPhrase mounted under
// VerifyPhrase, so coming back fires focus rather than remounting.
const nav = vi.hoisted(() => {
    const listeners = new Map<string, () => void>()
    return {
        navigate: vi.fn(),
        goBack: vi.fn(),
        addListener: (event: string, cb: () => void) => {
            listeners.set(event, cb)
            return () => listeners.delete(event)
        },
        fireFocus: () => listeners.get('focus')?.(),
        reset: () => listeners.clear(),
    }
})

// Stable like production's useCallback([]); a fresh buffer per call, since the
// screen keeps a zeroable copy.
const mocks = vi.hoisted(() => ({
    executeWithMnemonic: vi.fn((handler: (src: Uint16Array) => void) => {
        handler(Uint16Array.from([10, 20, 30]))
        return Promise.resolve()
    }),
    requirePinVerification: vi.fn(() => Promise.resolve(true)),
    usePreventScreenCapture: vi.fn(() => true),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => nav,
}))

vi.mock('@hooks/usePreventScreenCapture', () => ({
    usePreventScreenCapture: mocks.usePreventScreenCapture,
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => mocks.requirePinVerification,
}))

vi.mock('../../../hooks/useMnemonicForAddress', () => ({
    useMnemonicForAddress: () => ({
        executeWithMnemonic: mocks.executeWithMnemonic,
    }),
}))

import { useShowPhraseScreen } from '../useShowPhraseScreen'

const ACCOUNT = {
    id: 'account-1',
    name: '',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
    chains: { algorand: { address: 'ADDR', keyPairId: 'key-1' } },
}

describe('useShowPhraseScreen', () => {
    beforeEach(() => {
        nav.reset()
        mocks.requirePinVerification.mockResolvedValue(true)
        vi.mocked(useSelectedAccount).mockReturnValue(ACCOUNT as never)
    })

    it('blocks screen capture while mounted', () => {
        renderHook(() => useShowPhraseScreen('onboarding'))

        expect(mocks.usePreventScreenCapture).toHaveBeenCalledWith(
            'backup-show-phrase',
        )
    })

    it('keeps the phrase as the index buffer the KMS handler receives, never as words', async () => {
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(result.current.wordIndices).toBeInstanceOf(Uint16Array)
        expect(Array.from(result.current.wordIndices ?? [])).toEqual([
            10, 20, 30,
        ])
    })

    it('zeroes the buffer and continues to VerifyPhrase in onboarding', async () => {
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        act(() => result.current.onContinue())

        expect(Array.from(retained)).toEqual([0, 0, 0])
        expect(result.current.wordIndices).toBeNull()
        expect(nav.navigate).toHaveBeenCalledWith('VerifyPhrase')
    })

    it('re-reveals the phrase when the user comes back from VerifyPhrase', async () => {
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        act(() => result.current.onContinue())

        act(() => nav.fireFocus())

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
    })

    it('zeroes the previous buffer when a re-fetch replaces it', async () => {
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const first = result.current.wordIndices!

        act(() => nav.fireFocus())
        await waitFor(() => expect(result.current.wordIndices).not.toBe(first))

        expect(Array.from(first)).toEqual([0, 0, 0])
    })

    it('zeroes the retained buffer when the screen unmounts', async () => {
        const { result, unmount } = renderHook(() =>
            useShowPhraseScreen('onboarding'),
        )
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        unmount()

        expect(Array.from(retained)).toEqual([0, 0, 0])
    })

    it('reports a failed read without a buffer', async () => {
        mocks.executeWithMnemonic.mockRejectedValueOnce(new Error('locked'))

        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))

        await waitFor(() => expect(result.current.hasError).toBe(true))
        expect(result.current.wordIndices).toBeNull()
    })

    it('re-reads the phrase on retry after a failed read', async () => {
        mocks.executeWithMnemonic.mockRejectedValueOnce(new Error('locked'))
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))
        await waitFor(() => expect(result.current.hasError).toBe(true))

        act(() => result.current.retry())

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(result.current.hasError).toBe(false)
    })

    it('reads the phrase in onboarding without asking for the PIN just set', async () => {
        const { result } = renderHook(() => useShowPhraseScreen('onboarding'))

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(mocks.requirePinVerification).not.toHaveBeenCalled()
    })

    it('reads nothing in settings until the PIN verifies, and only closes', async () => {
        let resolvePrompt: (isVerified: boolean) => void = () => {}
        mocks.requirePinVerification.mockReturnValue(
            new Promise<boolean>(resolve => {
                resolvePrompt = resolve
            }),
        )

        const { result } = renderHook(() => useShowPhraseScreen('settings'))
        expect(mocks.executeWithMnemonic).not.toHaveBeenCalled()

        await act(async () => resolvePrompt(true))
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        act(() => result.current.onContinue())

        expect(Array.from(retained)).toEqual([0, 0, 0])
        expect(nav.goBack).toHaveBeenCalledTimes(1)
        expect(nav.navigate).not.toHaveBeenCalled()
    })

    it('reads nothing in the backup flow until the PIN verifies, then goes on to verify', async () => {
        let resolvePrompt: (isVerified: boolean) => void = () => {}
        mocks.requirePinVerification.mockReturnValue(
            new Promise<boolean>(resolve => {
                resolvePrompt = resolve
            }),
        )

        const { result } = renderHook(() => useShowPhraseScreen('backup'))
        expect(result.current.isPinGateResolved).toBe(false)
        expect(mocks.executeWithMnemonic).not.toHaveBeenCalled()

        await act(async () => resolvePrompt(true))
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        act(() => result.current.onContinue())

        expect(Array.from(retained)).toEqual([0, 0, 0])
        expect(nav.navigate).toHaveBeenCalledWith('VerifyPhrase')
        expect(nav.goBack).not.toHaveBeenCalled()
    })

    it('leaves the backup flow without reading when the PIN prompt is dismissed', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)

        renderHook(() => useShowPhraseScreen('backup'))

        await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
        expect(mocks.executeWithMnemonic).not.toHaveBeenCalled()
    })

    it('leaves settings without reading when the PIN prompt is dismissed', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)

        renderHook(() => useShowPhraseScreen('settings'))

        await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
        expect(mocks.executeWithMnemonic).not.toHaveBeenCalled()
    })

    it('leaves without reading when the PIN gate itself fails', async () => {
        mocks.requirePinVerification.mockRejectedValue(new Error('keystore'))

        renderHook(() => useShowPhraseScreen('settings'))

        await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
        expect(mocks.executeWithMnemonic).not.toHaveBeenCalled()
    })
})
