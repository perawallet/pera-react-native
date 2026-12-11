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

import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Hand-driven react-navigation focus. The screen sits in a native stack that
// keeps it mounted across forward/back nav, so the bug only shows on refocus —
// the integration navigator can't reproduce it (it remounts).
const nav = vi.hoisted(() => {
    const listeners = new Map<string, () => void>()
    const navigate = vi.fn()
    const goBack = vi.fn()
    const replace = vi.fn()
    return {
        navigate,
        goBack,
        replace,
        addListener: (event: string, cb: () => void) => {
            listeners.set(event, cb)
            return () => listeners.delete(event)
        },
        fireFocus: () => listeners.get('focus')?.(),
        reset: () => {
            listeners.clear()
            navigate.mockClear()
            goBack.mockClear()
            replace.mockClear()
        },
    }
})

// Stable across renders like production's useCallback([]) — fresh functions
// would re-fire the dependent effects into an infinite loop. Fresh buffer per
// call, since the screen keeps a zeroable copy.
const executeWithMnemonic = vi.hoisted(() =>
    vi.fn((handler: (src: Uint16Array) => void) => {
        handler(Uint16Array.from([10, 20, 30]))
        return Promise.resolve()
    }),
)
const requirePinVerification = vi.hoisted(() =>
    vi.fn(() => Promise.resolve(true)),
)

// The real gate runs against a stubbed prompt, so declining still navigates back.
vi.mock('@modules/security/hooks/useRequirePinVerification', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: requirePinVerification,
    }),
}))

vi.mock('@modules/security', async () => ({
    usePinGatedScreen: (
        await vi.importActual<
            typeof import('@modules/security/hooks/usePinGatedScreen')
        >('@modules/security/hooks/usePinGatedScreen')
    ).usePinGatedScreen,
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => nav,
    useRoute: () => ({ params: { address: 'ADDR' } }),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: (selector: (state: unknown) => unknown) =>
        selector({
            accounts: [
                {
                    id: 'account-1',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'ADDR' } },
                },
            ],
        }),
    findAccountByAnyChainAddress: (
        accounts: { chains: Record<string, { address: string }> }[],
        address: string,
    ) =>
        accounts.find(a =>
            Object.values(a.chains).some(entry => entry.address === address),
        ),
}))

const MissingEntropyError = vi.hoisted(
    () => class MissingEntropyError extends Error {},
)

vi.mock('@perawallet/wallet-core-kms', () => ({
    zeroBytes: (buffer: Uint16Array | null) => {
        buffer?.fill(0)
    },
    MissingEntropyError,
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

vi.mock('../../../hooks', () => ({
    useMnemonicForAddress: () => ({ executeWithMnemonic }),
    usePassphraseAccount: () => null,
}))

import { useBackupReminderMnemonicScreen } from '../useBackupReminderMnemonicScreen'

describe('useBackupReminderMnemonicScreen', () => {
    beforeEach(() => {
        nav.reset()
        executeWithMnemonic.mockClear()
        executeWithMnemonic.mockImplementation(handler => {
            handler(Uint16Array.from([10, 20, 30]))
            return Promise.resolve()
        })
        requirePinVerification.mockResolvedValue(true)
    })

    it('does not fetch the mnemonic until the PIN or password prompt verifies', async () => {
        let resolvePrompt: (isVerified: boolean) => void = () => {}
        requirePinVerification.mockReturnValue(
            new Promise<boolean>(resolve => {
                resolvePrompt = resolve
            }),
        )

        const { result } = renderHook(() => useBackupReminderMnemonicScreen())

        expect(requirePinVerification).toHaveBeenCalledTimes(1)
        expect(result.current.isPinGateResolved).toBe(false)
        expect(executeWithMnemonic).not.toHaveBeenCalled()

        await act(async () => {
            resolvePrompt(true)
        })

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(executeWithMnemonic).toHaveBeenCalledTimes(1)
    })

    it('leaves the screen without revealing when the prompt is dismissed', async () => {
        requirePinVerification.mockResolvedValue(false)

        const { result } = renderHook(() => useBackupReminderMnemonicScreen())

        await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
        expect(result.current.isPinGateResolved).toBe(false)
        expect(executeWithMnemonic).not.toHaveBeenCalled()
    })

    it('re-reveals the mnemonic when the user returns from the verification screen', async () => {
        const { result } = renderHook(() => useBackupReminderMnemonicScreen())

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(Array.from(result.current.wordIndices ?? [])).toEqual([
            10, 20, 30,
        ])

        // Forward to verification: onContinue zeroes the buffer.
        act(() => {
            result.current.onContinue()
        })
        expect(result.current.wordIndices).toBeNull()
        expect(nav.navigate).toHaveBeenCalledWith('BackupVerification', {
            address: 'ADDR',
        })

        // Back to the screen: focus re-runs the loader.
        act(() => {
            nav.fireFocus()
        })
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        expect(Array.from(result.current.wordIndices ?? [])).toEqual([
            10, 20, 30,
        ])
    })

    it('zeroes the retained buffer when the screen unmounts', async () => {
        const { result, unmount } = renderHook(() =>
            useBackupReminderMnemonicScreen(),
        )

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        unmount()

        // Routing this wipe through a setState updater silently skipped it:
        // React does not invoke updaters on an unmounted fiber.
        expect(Array.from(retained)).toEqual([0, 0, 0])
    })

    it('zeroes the previous buffer when a re-fetch replaces it', async () => {
        const { result } = renderHook(() => useBackupReminderMnemonicScreen())

        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const first = result.current.wordIndices!

        act(() => {
            nav.fireFocus()
        })
        await waitFor(() => expect(result.current.wordIndices).not.toBe(first))

        expect(Array.from(first)).toEqual([0, 0, 0])
    })

    it('offers to restore a passphrase this device can’t read, in place of the screen', async () => {
        executeWithMnemonic.mockImplementation(() =>
            Promise.reject(new MissingEntropyError()),
        )

        const { result } = renderHook(() => useBackupReminderMnemonicScreen())

        await waitFor(() => expect(result.current.isEntropyMissing).toBe(true))
        act(() => {
            result.current.onRestore()
        })
        expect(nav.replace).toHaveBeenCalledWith('BackupRestorePassphrase', {
            address: 'ADDR',
        })
    })
})
