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

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { createChainProvider } from '@test-utils/chainProvider'
import { useKnownAddresses } from '../useKnownAddresses'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))
beforeAll(() => {
    provider.current = createChainProvider()
})

type FakeAccount = {
    name?: string
    isWatch?: boolean
    chains: Record<string, { address: string }>
}

const mocks = vi.hoisted(() => ({
    accounts: [] as FakeAccount[],
    counterparties: [] as { address: string; hasBeenPaid: boolean }[],
    counterpartiesQuery: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAllAccounts: () => mocks.accounts,
    chainAccountOf: (account: FakeAccount, chainId: string) =>
        account.chains[chainId],
    canSignWith: (account: FakeAccount) => !account.isWatch,
}))

vi.mock('@perawallet/wallet-core-transactions', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-transactions')
    >()),
    useTrustedCounterpartiesQuery: (params: unknown) => {
        mocks.counterpartiesQuery(params)
        return {
            data: mocks.counterparties,
            isPending: false,
            hasSenderHistory: true,
        }
    },
}))

const ETHEREUM: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }

describe('useKnownAddresses', () => {
    beforeEach(() => {
        mocks.counterpartiesQuery.mockClear()
        mocks.accounts = [
            { name: 'Main', chains: { ethereum: { address: '0xOWN' } } },
            { name: 'Savings', chains: { ethereum: { address: '0xSAVINGS' } } },
            {
                name: 'Exchange',
                isWatch: true,
                chains: { ethereum: { address: '0xWATCHED' } },
            },
            { name: 'Algo only', chains: { algorand: { address: 'ALGO' } } },
        ]
        mocks.counterparties = [
            { address: '0xPAYEE', hasBeenPaid: true },
            { address: '0xPAYER', hasBeenPaid: false },
        ]
    })

    it("lists the chain's wallet and history addresses by source", () => {
        const { result } = renderHook(() =>
            useKnownAddresses({
                scope: ETHEREUM,
                senderAddress: '0xOWN',
                isEnabled: true,
            }),
        )

        expect(result.current.knownAddresses).toEqual([
            { address: '0xOWN', source: 'own-account', name: 'Main' },
            { address: '0xSAVINGS', source: 'own-account', name: 'Savings' },
            {
                address: '0xWATCHED',
                source: 'watched-account',
                name: 'Exchange',
            },
            { address: '0xPAYEE', source: 'history', isInboundOnly: false },
            { address: '0xPAYER', source: 'history', isInboundOnly: true },
        ])
    })

    it('reads the history of the accounts it can sign for only', () => {
        renderHook(() =>
            useKnownAddresses({
                scope: ETHEREUM,
                senderAddress: '0xOWN',
                isEnabled: false,
            }),
        )

        expect(mocks.counterpartiesQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                accountAddresses: ['0xOWN', '0xSAVINGS'],
                isEnabled: false,
            }),
        )
    })

    it("reads only the sender's history when asked to", () => {
        renderHook(() =>
            useKnownAddresses({
                scope: ETHEREUM,
                senderAddress: '0xsavings',
                isEnabled: true,
                isSenderHistoryOnly: true,
            }),
        )

        expect(mocks.counterpartiesQuery).toHaveBeenCalledWith(
            expect.objectContaining({ accountAddresses: ['0xSAVINGS'] }),
        )
    })

    it('reads no history when the sender is a watched account', () => {
        renderHook(() =>
            useKnownAddresses({
                scope: ETHEREUM,
                senderAddress: '0xWATCHED',
                isEnabled: true,
                isSenderHistoryOnly: true,
            }),
        )

        expect(mocks.counterpartiesQuery).toHaveBeenCalledWith(
            expect.objectContaining({ accountAddresses: [] }),
        )
    })
})
