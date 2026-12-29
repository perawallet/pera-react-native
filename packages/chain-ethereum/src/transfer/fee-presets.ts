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

import {
    i18nKey,
    type LocalizedText,
} from '@perawallet/wallet-core-chain-contract'

/** Slowest first, which is the display order. */
export const EVM_FEE_PRESETS = ['slow', 'normal', 'fast'] as const

export type EvmFeePreset = (typeof EVM_FEE_PRESETS)[number]

export const EVM_DEFAULT_FEE_PRESET: EvmFeePreset = 'normal'

export const EVM_FEE_PRESET_LABELS: Record<EvmFeePreset, LocalizedText> = {
    slow: { key: i18nKey('send_funds.fee.slow') },
    normal: { key: i18nKey('send_funds.fee.normal') },
    fast: { key: i18nKey('send_funds.fee.fast') },
}

/** The preset a build prices at: unset, or an id picked on another chain, means the default. */
export const resolveEvmFeePreset = (presetId?: string): EvmFeePreset =>
    EVM_FEE_PRESETS.find(preset => preset === presetId) ??
    EVM_DEFAULT_FEE_PRESET
