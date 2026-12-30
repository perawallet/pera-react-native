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
    type ChainDescriptor,
    type NativeAssetInfo,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { NATIVE_ASSET_GLYPHS, NATIVE_ASSET_ICONS } from './icons.generated'
import type { NativeAssetGlyph } from './types'

const nativeDescriptorOf = (ref: AssetRef): Optional<ChainDescriptor> => {
    const { chains } = getProvider()
    if (!chains.has(ref.chainId)) return undefined
    const { descriptor } = chains.get(ref.chainId)
    return isNativeAsset(ref, descriptor) ? descriptor : undefined
}

/** Undefined for a token, or for a chain this build doesn't register. */
export const nativeAssetInfoOf = (ref: AssetRef): Optional<NativeAssetInfo> =>
    nativeDescriptorOf(ref)?.nativeAsset

export const nativeAssetIconOf = (
    ref: AssetRef,
): Optional<ComponentType<SvgProps>> => {
    const descriptor = nativeDescriptorOf(ref)
    return descriptor && NATIVE_ASSET_ICONS[descriptor.family](ref.chainId)
}

export const nativeAssetGlyphOf = (
    ref: AssetRef,
): Optional<NativeAssetGlyph> => {
    const descriptor = nativeDescriptorOf(ref)
    return descriptor && NATIVE_ASSET_GLYPHS[descriptor.family]
}
