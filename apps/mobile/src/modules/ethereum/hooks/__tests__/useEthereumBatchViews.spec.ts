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
import { toEthereumNative } from '@perawallet/wallet-core-chain-ethereum'
import { useEthereumBatchViews } from '../useEthereumBatchViews'

const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' }
const mockPipeline = vi.hoisted(() => ({
    current: { allTransactions: [] as unknown[], currentRequest: undefined },
}))
vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<object>()),
    useSigningPipeline: () => mockPipeline.current,
}))
vi.mock('@modules/signing', () => ({
    useSignRequestScope: () => SCOPE,
}))

const VIEW = {
    kind: 'contract-call' as const,
    from: '0x1111111111111111111111111111111111111111' as const,
    to: '0x2222222222222222222222222222222222222222' as const,
    value: new Decimal(0),
    data: '0x' as const,
    isPreview: true as const,
}

describe('useEthereumBatchViews', () => {
    it('Given every call reads, when rendered, then it returns their views in order', () => {
        mockPipeline.current = {
            allTransactions: [toEthereumNative(VIEW), toEthereumNative(VIEW)],
            currentRequest: undefined,
        }

        const { result } = renderHook(() => useEthereumBatchViews())

        expect(result.current).toEqual({ scope: SCOPE, views: [VIEW, VIEW] })
    })

    it('Given a call that does not read as an EVM view, when rendered, then there are no views to sum', () => {
        mockPipeline.current = {
            allTransactions: [
                toEthereumNative(VIEW),
                { family: 'algorand', transaction: {} },
            ],
            currentRequest: undefined,
        }

        const { result } = renderHook(() => useEthereumBatchViews())

        expect(result.current.views).toBeNull()
    })
})
