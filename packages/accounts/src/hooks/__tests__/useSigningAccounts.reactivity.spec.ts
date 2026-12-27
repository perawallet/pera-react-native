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

// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { addressOn, authorityOf } from '../../credentials/accessors'
import { testAccount } from '../../__tests__/accountFactory'
import { useAccountChainStateStore, useAccountsStore } from '../../store'
import {
    fakeAccountsChain,
    registerFakeAccountsChain,
    seedAuthority,
} from '../../__tests__/fakeAccountsChain'
import { useCanSignWith } from '../useCanSignWith'
import { useSigningAccounts, useSigningAccountsOn } from '../useSigningAccounts'

const watch = testAccount('watch', 'W', { id: 'W' })
const signer = testAccount('local', 'S', { id: 'S' })

const resolveRekeyedSigner = () =>
    vi
        .mocked(fakeAccountsChain().adapter.resolveSigner)
        .mockImplementation((account, accounts, scope) => {
            const auth = accounts.find(
                a => addressOn(a, scope) === authorityOf(account, scope),
            )
            if (auth) return { kind: 'ok', signer: auth }
            return account.custody.kind === 'watch'
                ? { kind: 'watch', account }
                : { kind: 'ok', signer: account }
        })

beforeEach(() => {
    useAccountsStore.getState().resetState()
    useAccountChainStateStore.getState().resetState()
    useNetworkStore.getState().setMode('live')
    registerFakeAccountsChain()
})

describe('useSigningAccounts', () => {
    it('picks up an authority recorded after mount', () => {
        useAccountsStore.getState().setAccounts([watch, signer])
        resolveRekeyedSigner()
        const { result } = renderHook(() => useSigningAccounts('algorand'))
        expect(result.current).toEqual([signer])

        act(() => seedAuthority('W', 'S'))

        expect(result.current).toEqual([watch, signer])
    })
})

describe('useSigningAccountsOn', () => {
    it('picks up an authority recorded after mount', () => {
        useAccountsStore.getState().setAccounts([watch, signer])
        resolveRekeyedSigner()
        const { result } = renderHook(() => useSigningAccountsOn(['algorand']))
        expect(result.current).toEqual([signer])

        act(() => seedAuthority('W', 'S'))

        expect(result.current).toEqual([watch, signer])
    })

    it('returns the same list across renders given a fresh chainIds array', () => {
        useAccountsStore.getState().setAccounts([watch, signer])
        resolveRekeyedSigner()
        const { result, rerender } = renderHook(() =>
            useSigningAccountsOn(['algorand']),
        )
        const first = result.current

        rerender()

        expect(result.current).toBe(first)
    })
})

describe('useCanSignWith', () => {
    it('follows an authority recorded after mount and a network switch', () => {
        useAccountsStore.getState().setAccounts([watch, signer])
        resolveRekeyedSigner()
        const { result } = renderHook(() => useCanSignWith(watch, 'algorand'))
        expect(result.current).toBe(false)

        act(() => seedAuthority('W', 'S'))
        expect(result.current).toBe(true)

        act(() => useNetworkStore.getState().setMode('test'))
        expect(result.current).toBe(false)
    })
})
