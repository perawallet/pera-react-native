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
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
    FAKE_NATIVE_ASSET,
    registerFakeAssetsAdapter,
} from '../../__tests__/fakeAssetsChain'
import { useIsNativeAssetId } from '../useIsNativeAssetId'

const ETHEREUM_SEPOLIA = { chainId: 'ethereum', networkId: 'sepolia' } as const
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

describe('useIsNativeAssetId', () => {
    beforeEach(() => {
        registerFakeAssetsAdapter()
    })

    it.each([ALGORAND_MAINNET, ETHEREUM_SEPOLIA])(
        'matches the native id ($chainId)',
        scope => {
            registerFakeAssetsAdapter({ chainId: scope.chainId })
            const { result } = renderHook(() => useIsNativeAssetId(scope))

            expect(result.current(FAKE_NATIVE_ASSET.assetId)).toBe(true)
        },
    )

    it('rejects other ids and a missing id', () => {
        const { result } = renderHook(() =>
            useIsNativeAssetId(ALGORAND_MAINNET),
        )

        expect(result.current('31566704')).toBe(false)
        expect(result.current(null)).toBe(false)
        expect(result.current(undefined)).toBe(false)
    })

    it('returns the same predicate across renders', () => {
        const { result, rerender } = renderHook(() =>
            useIsNativeAssetId(ALGORAND_MAINNET),
        )
        const first = result.current

        rerender()

        expect(result.current).toBe(first)
    })
})
