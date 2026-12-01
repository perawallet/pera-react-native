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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { useChainLabel, useChainNetworkLabel } from '../useChainLabel'

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, params?: { chain: string }) =>
            params ? `${key}:${params.chain}` : key,
    }),
}))

describe('useChainLabel', () => {
    beforeEach(() => {
        registerEthereumChain()
    })

    afterEach(() => {
        restoreAlgorandOnlyChains()
    })

    it('names the chain by its registered display name', () => {
        const ethereum = renderHook(() => useChainLabel('ethereum')).result
            .current
        const algorand = renderHook(() => useChainLabel('algorand')).result
            .current

        expect(ethereum.label).toBe(
            'account_details.assets.chain_network:Ethereum',
        )
        expect(algorand.label).toBe(
            'account_details.assets.chain_network:Algorand',
        )
    })

    it('falls back to the chain id for a chain that is not registered', () => {
        const { result } = renderHook(() => useChainLabel('polygon'))

        expect(result.current.label).toBe(
            'account_details.assets.chain_network:polygon',
        )
    })

    it('shows the label it is handed instead of the network text', () => {
        const { result } = renderHook(() =>
            useChainLabel('ethereum', { label: 'Ethereum' }),
        )

        expect(result.current.label).toBe('Ethereum')
    })

    it('gives the TestNet badge text for a test network', () => {
        const { result } = renderHook(() =>
            useChainLabel('ethereum', { isTestnet: true }),
        )

        expect(result.current.testnetBadgeLabel).toBe(
            'common.network_label.testnet',
        )
    })

    it('gives no badge text unless the network is a test network', () => {
        const unset = renderHook(() => useChainLabel('ethereum')).result.current
        const off = renderHook(() =>
            useChainLabel('ethereum', { isTestnet: false }),
        ).result.current

        expect(unset.testnetBadgeLabel).toBeUndefined()
        expect(off.testnetBadgeLabel).toBeUndefined()
    })

    it('names any chain it is handed, for one label per list row', () => {
        const { result } = renderHook(() => useChainNetworkLabel())

        expect(result.current('ethereum')).toBe(
            'account_details.assets.chain_network:Ethereum',
        )
    })
})
