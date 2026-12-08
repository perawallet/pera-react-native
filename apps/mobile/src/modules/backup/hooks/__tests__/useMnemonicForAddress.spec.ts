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

import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { type WalletAccount } from '@perawallet/wallet-core-accounts'

const mockExecuteWithMnemonic = vi.fn()
const mockRestoreHDEntropy = vi.fn()
vi.mock('@perawallet/wallet-core-kms', () => ({
    useKMS: () => ({
        executeWithMnemonic: mockExecuteWithMnemonic,
        restoreHDEntropy: mockRestoreHDEntropy,
    }),
    BACKUP_ACCESS_DOMAIN: 'backup-flow',
}))

import { useMnemonicForAddress } from '../useMnemonicForAddress'

describe('useMnemonicForAddress', () => {
    beforeEach(() => {
        mockExecuteWithMnemonic.mockReset()
        mockExecuteWithMnemonic.mockResolvedValue('result')
    })

    test('forwards keyPairId to KMS for an HD account', async () => {
        const account: WalletAccount = {
            id: 'hd-account-match',
            name: '',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 1, keyIndex: 0 },
            },
            chains: { algorand: { address: 'HD_ADDR', keyPairId: 'wallet-1' } },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('HD_ADDR', account),
        )

        const handler = vi.fn()
        await result.current.executeWithMnemonic(handler)

        expect(mockExecuteWithMnemonic).toHaveBeenCalledWith(
            'wallet-1',
            'backup-flow',
            handler,
        )
    })

    test('reads the key on whichever chain holds the address', async () => {
        const account: WalletAccount = {
            id: 'hd-evm-account',
            name: '',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: {
                algorand: { address: 'ALGO_ADDR', keyPairId: 'algo-key' },
                ethereum: { address: '0xETH_ADDR', keyPairId: 'eth-key' },
            },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('0xETH_ADDR', account),
        )

        const handler = vi.fn()
        await result.current.executeWithMnemonic(handler)

        expect(mockExecuteWithMnemonic).toHaveBeenCalledWith(
            'eth-key',
            'backup-flow',
            handler,
        )
    })

    test('forwards keyPairId to KMS for an algo25 account', async () => {
        const account: WalletAccount = {
            id: 'algo25-account',
            name: '',
            custody: { kind: 'local', seed: null },
            chains: {
                algorand: { address: 'A25_ADDR', keyPairId: 'wallet-2' },
            },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('A25_ADDR', account),
        )

        const handler = vi.fn()
        await result.current.executeWithMnemonic(handler)

        expect(mockExecuteWithMnemonic).toHaveBeenCalledWith(
            'wallet-2',
            'backup-flow',
            handler,
        )
    })

    test('forwards keyPairId to KMS for a quantum account', async () => {
        const account: WalletAccount = {
            id: 'quantum-account',
            name: '',
            custody: { kind: 'local', seed: 'quantum' },
            chains: { algorand: { address: 'Q_ADDR', keyPairId: 'wallet-q' } },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('Q_ADDR', account),
        )

        const handler = vi.fn()
        await result.current.executeWithMnemonic(handler)

        expect(mockExecuteWithMnemonic).toHaveBeenCalledWith(
            'wallet-q',
            'backup-flow',
            handler,
        )
    })

    test('throws when address is missing', async () => {
        const { result } = renderHook(() =>
            useMnemonicForAddress(undefined, null),
        )

        await expect(
            result.current.executeWithMnemonic(vi.fn()),
        ).rejects.toThrow('Account not found')
    })

    test('throws when account address does not match the requested address', async () => {
        const account: WalletAccount = {
            id: 'hd-account-mismatch',
            name: '',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: {
                algorand: { address: 'OTHER_ADDR', keyPairId: 'wallet-1' },
            },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('HD_ADDR', account),
        )

        await expect(
            result.current.executeWithMnemonic(vi.fn()),
        ).rejects.toThrow('Account not found')
    })

    test('throws for unsupported account types', async () => {
        const account: WalletAccount = {
            id: 'watch-account',
            name: '',
            custody: { kind: 'watch' },
            chains: { algorand: { address: 'WATCH_ADDR' } },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('WATCH_ADDR', account),
        )

        await expect(
            result.current.executeWithMnemonic(vi.fn()),
        ).rejects.toThrow('Account type does not support backup')
    })

    test('restores the entropy through the same key as reading the passphrase', async () => {
        const account: WalletAccount = {
            id: 'hd-account-restore',
            name: '',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: { algorand: { address: 'HD_ADDR', keyPairId: 'wallet-1' } },
        }
        const indices = Uint16Array.from([1, 2, 3])

        const { result } = renderHook(() =>
            useMnemonicForAddress('HD_ADDR', account),
        )
        await result.current.restoreEntropy(indices)

        expect(mockRestoreHDEntropy).toHaveBeenCalledWith(
            'wallet-1',
            'backup-flow',
            indices,
        )
    })

    test('refuses to restore for an account without a recovery seed', async () => {
        const account: WalletAccount = {
            id: 'watch-account',
            name: '',
            custody: { kind: 'watch' },
            chains: { algorand: { address: 'WATCH_ADDR' } },
        }

        const { result } = renderHook(() =>
            useMnemonicForAddress('WATCH_ADDR', account),
        )

        await expect(
            result.current.restoreEntropy(Uint16Array.from([1])),
        ).rejects.toThrow('Account type does not support backup')
        expect(mockRestoreHDEntropy).not.toHaveBeenCalled()
    })
})
