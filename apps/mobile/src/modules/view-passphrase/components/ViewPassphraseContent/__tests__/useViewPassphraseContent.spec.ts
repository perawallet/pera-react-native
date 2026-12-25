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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

type TestAccount = { id: string; chains: Record<string, { address: string }> }

const accounts = vi.hoisted(() => ({ current: [] as unknown[] }))
const mockUseMnemonicForAddress = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: (selector: (state: unknown) => unknown) =>
        selector({ accounts: accounts.current }),
    findAccountByAnyChainAddress: (list: TestAccount[], address: string) =>
        list.find(a =>
            Object.values(a.chains).some(entry => entry.address === address),
        ),
}))

const MissingEntropyError = vi.hoisted(
    () => class MissingEntropyError extends Error {},
)

vi.mock('@perawallet/wallet-core-kms', () => ({
    zeroBytes: (buffer: Uint16Array | null) => buffer?.fill(0),
    MissingEntropyError,
}))

vi.mock('@modules/backup', async () => {
    const { usePassphraseAccount } =
        await import('@modules/backup/hooks/usePassphraseAccount')
    return {
        usePassphraseAccount,
        useMnemonicForAddress: mockUseMnemonicForAddress,
    }
})

import { useViewPassphraseContent } from '../useViewPassphraseContent'

describe('useViewPassphraseContent', () => {
    beforeEach(() => {
        mockUseMnemonicForAddress.mockReset()
        mockUseMnemonicForAddress.mockReturnValue({
            executeWithMnemonic: () => Promise.resolve(),
        })
    })

    it('finds an account on two chains by its address on the second', async () => {
        const both: TestAccount = {
            id: 'both',
            chains: {
                algorand: { address: 'ALGO_ADDR' },
                ethereum: { address: '0xETH_ADDR' },
            },
        }
        accounts.current = [both]

        const { result } = renderHook(() =>
            useViewPassphraseContent({ address: '0xETH_ADDR' }),
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(mockUseMnemonicForAddress).toHaveBeenCalledWith(
            '0xETH_ADDR',
            both,
        )
    })

    it('offers the restore when the passphrase is missing on this device', async () => {
        accounts.current = [
            { id: 'hd', chains: { algorand: { address: 'HD_ADDR' } } },
        ]
        mockUseMnemonicForAddress.mockReturnValue({
            executeWithMnemonic: () =>
                Promise.reject(new MissingEntropyError('wallet-1')),
        })

        const { result } = renderHook(() =>
            useViewPassphraseContent({ address: 'HD_ADDR' }),
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(result.current.isEntropyMissing).toBe(true)
    })

    it('zeroes the retained buffer when the sheet closes', async () => {
        mockUseMnemonicForAddress.mockReturnValue({
            executeWithMnemonic: async (
                handler: (indices: Uint16Array) => void,
            ) => handler(new Uint16Array([10, 20, 30])),
        })
        const { result, unmount } = renderHook(() =>
            useViewPassphraseContent({ address: 'HD_ADDR' }),
        )
        await waitFor(() => expect(result.current.wordIndices).not.toBeNull())
        const retained = result.current.wordIndices!

        unmount()

        expect(Array.from(retained)).toEqual([0, 0, 0])
    })

    it('treats any other failure as a plain error', async () => {
        accounts.current = [
            { id: 'hd', chains: { algorand: { address: 'HD_ADDR' } } },
        ]
        mockUseMnemonicForAddress.mockReturnValue({
            executeWithMnemonic: () => Promise.reject(new Error('locked')),
        })

        const { result } = renderHook(() =>
            useViewPassphraseContent({ address: 'HD_ADDR' }),
        )

        await waitFor(() => expect(result.current.error).not.toBeNull())
        expect(result.current.isEntropyMissing).toBe(false)
    })
})
