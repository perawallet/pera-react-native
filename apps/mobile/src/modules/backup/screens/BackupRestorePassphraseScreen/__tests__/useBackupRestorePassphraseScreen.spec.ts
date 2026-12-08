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

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

const goBack = vi.fn()
vi.mock('@react-navigation/native', async importOriginal => ({
    ...(await importOriginal<typeof import('@react-navigation/native')>()),
    useNavigation: () => ({ getParent: () => ({ goBack }) }),
    useRoute: () => ({ params: { address: 'HD_ADDR', accountId: 'hd-1' } }),
}))

vi.mock('@hooks/useLanguage')

const errorToast = vi.fn()
const successToast = vi.fn()
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast, successToast }),
}))

const showError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError }),
}))

// `useMnemonicWordEntry` re-reads the clipboard on a paste-sized delta; an
// empty read makes it fall through to the typed value.
vi.mock('@hooks/useClipboard', () => ({
    useClipboard: () => ({ readText: async () => '' }),
}))

let isPinGateResolved = true
vi.mock('@modules/security', () => ({
    usePinGatedScreen: () => isPinGateResolved,
}))

const restoreEntropy = vi.fn()
vi.mock('../../../hooks', () => ({
    usePassphraseAccount: () => ({ id: 'hd-1' }),
    useMnemonicForAddress: () => ({ restoreEntropy }),
}))

import { PassphraseMismatchError } from '@perawallet/wallet-core-kms'
import { useBackupRestorePassphraseScreen } from '../useBackupRestorePassphraseScreen'

// Words from the mocked wordlist; the checksum is kms's to check, not this hook's.
const PHRASE = [...Array.from({ length: 23 }, () => 'abandon'), 'about']

const enterPhrase = async (result: {
    current: ReturnType<typeof useBackupRestorePassphraseScreen>
}) => {
    await act(async () => {
        result.current.handleWordChange(PHRASE.join(' '), 0)
    })
}

describe('useBackupRestorePassphraseScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        isPinGateResolved = true
        restoreEntropy.mockResolvedValue(undefined)
    })

    it('can’t restore until every slot holds a wordlist word', async () => {
        const { result } = renderHook(() => useBackupRestorePassphraseScreen())
        expect(result.current.canRestore).toBe(false)

        await act(async () => {
            result.current.handleWordChange('notaword', 0)
        })
        await act(() => result.current.handleRestore())

        expect(result.current.canRestore).toBe(false)
        expect(restoreEntropy).not.toHaveBeenCalled()
    })

    it('can’t restore before the PIN is confirmed', async () => {
        isPinGateResolved = false
        const { result } = renderHook(() => useBackupRestorePassphraseScreen())
        await enterPhrase(result)

        await act(() => result.current.handleRestore())

        expect(result.current.canRestore).toBe(false)
        expect(restoreEntropy).not.toHaveBeenCalled()
    })

    it('restores from the entered words, zeroes them, and leaves the backup stack', async () => {
        let received: Uint16Array | undefined
        restoreEntropy.mockImplementation(async (indices: Uint16Array) => {
            received = indices
            expect(indices).toHaveLength(24)
            expect(indices.some(index => index !== 0)).toBe(true)
        })
        const { result } = renderHook(() => useBackupRestorePassphraseScreen())
        await enterPhrase(result)

        await act(() => result.current.handleRestore())

        expect(restoreEntropy).toHaveBeenCalledOnce()
        expect(received?.every(index => index === 0)).toBe(true)
        expect(successToast).toHaveBeenCalledWith(
            'restore_passphrase.screen.success_title',
            'restore_passphrase.screen.success_body',
        )
        expect(goBack).toHaveBeenCalledOnce()
        expect(result.current.isRestoring).toBe(false)
    })

    it('reports a passphrase from another wallet and stays on the screen', async () => {
        const mismatch = new PassphraseMismatchError('wallet-1')
        restoreEntropy.mockRejectedValue(mismatch)
        const { result } = renderHook(() => useBackupRestorePassphraseScreen())
        await enterPhrase(result)

        await act(() => result.current.handleRestore())

        expect(showError).toHaveBeenCalledWith(
            mismatch,
            'restore_passphrase.screen.error_title',
        )
        expect(successToast).not.toHaveBeenCalled()
        expect(goBack).not.toHaveBeenCalled()
    })

    it('ignores a second tap while a restore is running', async () => {
        let finish: () => void = () => {}
        restoreEntropy.mockImplementation(
            () => new Promise<void>(resolve => (finish = resolve)),
        )
        const { result } = renderHook(() => useBackupRestorePassphraseScreen())
        await enterPhrase(result)

        let first: Promise<void> = Promise.resolve()
        await act(async () => {
            first = result.current.handleRestore()
            void result.current.handleRestore()
        })
        await act(async () => {
            finish()
            await first
        })

        expect(restoreEntropy).toHaveBeenCalledOnce()
    })
})
