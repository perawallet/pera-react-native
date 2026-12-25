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

import {
    consumePendingAccountRollback,
    ensureAccountsWritable,
} from '@perawallet/wallet-core-accounts'
import { renderHook, act } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useRunCreateAccount } from '../useRunCreateAccount'

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
}))

const mockPush = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ push: mockPush }),
}))

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-shared')),
    deferToNextCycle: (callback: () => Promise<void>) => callback(),
}))

const ACCOUNT = { id: 'new', chains: {} }

describe('useRunCreateAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('shows the default progress title until a create overrides it', async () => {
        const { result } = renderHook(() => useRunCreateAccount())

        expect(result.current.creatingTitleKey).toBe(
            'onboarding.create_account.processing',
        )

        await act(async () => {
            result.current.runCreateAccount(
                () => new Promise(() => {}),
                'onboarding.add_account.quantum_creating_title' as never,
            )
        })

        expect(result.current.isCreatingAccount).toBe(true)
        expect(result.current.creatingTitleKey).toBe(
            'onboarding.add_account.quantum_creating_title',
        )
    })

    it('creates nothing, and shows the error, when the accounts store cannot save', async () => {
        const error = new Error('storage unavailable')
        vi.mocked(ensureAccountsWritable).mockRejectedValueOnce(error)
        const create = vi.fn(async () => ACCOUNT as never)
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(create)
        })

        expect(create).not.toHaveBeenCalled()
        expect(mockFunnel.failed).toHaveBeenCalledWith('create', error)
        expect(mockShowError).toHaveBeenCalledWith(error, expect.any(String))
        expect(mockPush).not.toHaveBeenCalled()
        expect(result.current.isCreatingAccount).toBe(false)
    })

    it('names the created account, then hides the progress overlay', async () => {
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(async () => ACCOUNT as never)
        })

        expect(mockPush).toHaveBeenCalledWith('NameAccount', {
            account: ACCOUNT,
        })
        expect(result.current.isCreatingAccount).toBe(false)
    })

    it('opens naming inside AddAccount with the return target when the caller sits outside it', async () => {
        const returnTo = { name: 'RekeyToQuantum', params: { screen: 'X' } }
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(
                async () => ACCOUNT as never,
                undefined,
                { returnTo, chainId: 'algorand', shouldOpenAddAccount: true },
            )
        })

        expect(mockPush).toHaveBeenCalledWith('AddAccount', {
            screen: 'NameAccount',
            params: { account: ACCOUNT, returnTo, chainId: 'algorand' },
        })
    })

    it('runs one create when called twice before the first settles', async () => {
        let resolveCreate: (account: unknown) => void = () => {}
        const create = vi.fn(
            () =>
                new Promise(resolve => {
                    resolveCreate = resolve
                }) as never,
        )
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(create)
            result.current.runCreateAccount(create)
        })

        expect(create).toHaveBeenCalledTimes(1)
        expect(mockFunnel.started).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveCreate(ACCOUNT)
        })

        expect(mockPush).toHaveBeenCalledTimes(1)
    })

    it('removes the keys of an account created after its screen was left', async () => {
        let resolveCreate: (account: unknown) => void = () => {}
        const create = () =>
            new Promise(resolve => {
                resolveCreate = resolve
            }) as never
        const { result, unmount } = renderHook(() => useRunCreateAccount())
        await act(async () => {
            result.current.runCreateAccount(create)
        })

        unmount()
        expect(consumePendingAccountRollback).not.toHaveBeenCalled()
        await act(async () => {
            resolveCreate(ACCOUNT)
        })

        expect(consumePendingAccountRollback).toHaveBeenCalledTimes(1)
        expect(mockPush).not.toHaveBeenCalled()
    })

    it('pushes nothing when the create returns no account', async () => {
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(async () => null)
        })

        expect(mockPush).not.toHaveBeenCalled()
    })

    it('shows an error and hides the progress overlay when the create fails', async () => {
        const { result } = renderHook(() => useRunCreateAccount())

        await act(async () => {
            result.current.runCreateAccount(async () => {
                throw new Error('keygen failed')
            })
        })

        expect(mockShowError).toHaveBeenCalledWith(
            expect.any(Error),
            'onboarding.create_account.error_title',
        )
        expect(result.current.isCreatingAccount).toBe(false)
    })
})
