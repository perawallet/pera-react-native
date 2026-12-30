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

// A separate entry so the assets barrel can draw chain and native-coin art without loading the registry.
export { ChainIcon, type ChainIconProps } from './components/ChainIcon'
export { NetworkIcon, type NetworkIconProps } from './components/NetworkIcon'
export {
    ChainLabel,
    useChainNetworkLabel,
    type ChainLabelProps,
} from './components/ChainLabel'
export {
    ChainIconStack,
    type ChainIconStackProps,
} from './components/ChainIconStack'
export {
    nativeAssetGlyphOf,
    nativeAssetIconOf,
    nativeAssetInfoOf,
} from './nativeAsset'
export type { NativeAssetGlyph } from './types'
export { ChainChip, type ChainChipProps } from './components/ChainChip'
export {
    ChainAvatarBadge,
    type ChainAvatarBadgeProps,
} from './components/ChainAvatarBadge'
