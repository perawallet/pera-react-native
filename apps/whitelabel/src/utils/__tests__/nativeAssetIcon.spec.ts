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

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createChainProvider } from '@test-utils/chainProvider'
import AlgoIcon from '../../assets/native-assets/algo.svg'
import EthereumIcon from '../../assets/native-assets/ethereum.svg'
import { nativeAssetIconOf } from '../nativeAssetIcon'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))
beforeAll(() => {
    provider.current = createChainProvider()
})

describe('nativeAssetIconOf', () => {
    it("draws each brand chain's native coin", () => {
        expect(nativeAssetIconOf({ chainId: 'algorand', assetId: '0' })).toBe(
            AlgoIcon,
        )
        expect(
            nativeAssetIconOf({ chainId: 'ethereum', assetId: 'native' }),
        ).toBe(EthereumIcon)
        // Base pays gas in ETH, so it draws the ETH coin.
        expect(nativeAssetIconOf({ chainId: 'base', assetId: 'native' })).toBe(
            EthereumIcon,
        )
    })

    it('has no art for a token, which keeps its own logo', () => {
        expect(
            nativeAssetIconOf({ chainId: 'algorand', assetId: '31566704' }),
        ).toBeUndefined()
    })

    it('has no art for a chain this build does not register', () => {
        expect(
            nativeAssetIconOf({ chainId: 'polygon', assetId: 'native' }),
        ).toBeUndefined()
    })
})
