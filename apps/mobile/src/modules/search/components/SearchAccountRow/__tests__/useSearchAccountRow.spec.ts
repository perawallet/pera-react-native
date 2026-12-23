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

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import {
    registerEthereumChain,
    registerEvmChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { useSearchAccountRow } from '../useSearchAccountRow'

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    chainDisplayNameOf: (chainId: string) =>
        ({ ethereum: 'Ethereum', base: 'Base' })[chainId] ?? 'Algorand',
}))

const ETH_ADDRESS = '0xc3d7aaaAaaAaaAAaaaaAaaaaaAAaaAAaaaAA5300'

const ACCOUNT: WalletAccount = {
    id: 'eth',
    name: 'ETH',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: {
            address: 'G5EAWABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDE2WVGE',
        },
        ethereum: { address: ETH_ADDRESS },
    },
}

const render = (chainId: 'algorand' | 'ethereum' | undefined, query: string) =>
    renderHook(() => useSearchAccountRow({ account: ACCOUNT, chainId, query }))
        .result.current

describe('useSearchAccountRow', () => {
    beforeAll(() => {
        registerEthereumChain()
        registerEvmChain('base')
    })
    afterAll(() => {
        addressCodecs.reset()
        restoreAlgorandOnlyChains()
    })

    it('shows nothing extra for a result with no chain', () => {
        expect(render(undefined, 'eth')).toEqual({
            searchedChainId: undefined,
            segments: [],
            chainName: '',
        })
    })

    it('shows nothing extra for a result on the home chain', () => {
        expect(render('algorand', 'g5eaw').searchedChainId).toBeUndefined()
    })

    it('highlights the match in the other chain address and names the network', () => {
        expect(render('ethereum', '0xc3')).toEqual({
            searchedChainId: 'ethereum',
            segments: [
                { text: '0xc3', isMatch: true },
                { text: 'd7...5300', isMatch: false },
            ],
            chainName: 'Ethereum',
        })
    })

    it('shows the address unmarked when the query matched the name, not the address', () => {
        expect(render('ethereum', 'ethereum').segments).toEqual([
            { text: '0xc3d7...5300', isMatch: false },
        ])
    })

    it('names every network the matched EVM address is on', () => {
        const onTwoEvmChains: WalletAccount = {
            ...ACCOUNT,
            chains: {
                ...ACCOUNT.chains,
                base: { address: ETH_ADDRESS },
            },
        }

        const { chainName } = renderHook(() =>
            useSearchAccountRow({
                account: onTwoEvmChains,
                chainId: 'ethereum',
                query: '0xc3',
            }),
        ).result.current

        expect(chainName).toBe('Ethereum, Base')
    })
})
