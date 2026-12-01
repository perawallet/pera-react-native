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

import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { describe, expect, it, vi } from 'vitest'
import { useEthereumBatchTotalFee } from '../useEthereumBatchTotalFee'

const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' }
const mockViews = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../../hooks/useEthereumBatchViews', () => ({
    useEthereumBatchViews: () => ({ scope: SCOPE, views: mockViews.current }),
}))

const priced = (maxFee: number) => ({
    kind: 'contract-call',
    nonce: 0,
    gas: 21_000n,
    fee: {
        maxFeePerGas: new Decimal(1),
        maxPriorityFeePerGas: new Decimal(0),
        maxFee: new Decimal(maxFee),
    },
})

describe('useEthereumBatchTotalFee', () => {
    it('Given a priced first call and a capped later call, when rendered, then the max fee is their sum in wei', () => {
        mockViews.current = [
            priced(100),
            { kind: 'contract-call', isPreview: true, maxFee: new Decimal(40) },
        ]

        const { result } = renderHook(() => useEthereumBatchTotalFee())

        expect(result.current).toEqual({
            scope: SCOPE,
            maxFee: new Decimal(140),
        })
    })

    it('Given a later call with no gas cap, when rendered, then the max fee is unknown', () => {
        mockViews.current = [
            priced(100),
            { kind: 'contract-call', isPreview: true },
        ]

        const { result } = renderHook(() => useEthereumBatchTotalFee())

        expect(result.current.maxFee).toBeNull()
    })

    it('Given calls that could not be read, when rendered, then the max fee is unknown', () => {
        mockViews.current = null

        const { result } = renderHook(() => useEthereumBatchTotalFee())

        expect(result.current.maxFee).toBeNull()
    })
})
