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

import type { ComponentType } from 'react'
import type { SvgProps } from 'react-native-svg'
import {
    isNativeAsset,
    type AssetRef,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import AlgoIcon from '../assets/native-assets/algo.svg'
import EthereumIcon from '../assets/native-assets/ethereum.svg'

// The native coin has no logo URL, so its art ships with the app. Only the
// brands' chains have art; another chain's coin keeps the initials. L2s that
// pay gas in ETH draw the ETH coin, not their own logo.
const NATIVE_ASSET_ICONS: Partial<Record<ChainId, ComponentType<SvgProps>>> = {
    algorand: AlgoIcon,
    ethereum: EthereumIcon,
    base: EthereumIcon,
}

/** Undefined for a token, or for a chain this build doesn't register. */
export const nativeAssetIconOf = (
    ref: AssetRef,
): Optional<ComponentType<SvgProps>> => {
    const { chains } = getProvider()
    if (!chains.has(ref.chainId)) return undefined
    return isNativeAsset(ref, chains.get(ref.chainId).descriptor)
        ? NATIVE_ASSET_ICONS[ref.chainId]
        : undefined
}
