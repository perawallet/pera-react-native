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

import { FeePresetPicker } from './FeePresetPicker'
import { SingleFeeRow } from './SingleFeeRow'
import type { FeeRowProps } from './types'

export const FeeRow = ({
    scope,
    presets,
    selectedPreset,
    canChoosePreset,
    isLoading,
    onPresetChange,
    accessory,
}: FeeRowProps) => {
    if (canChoosePreset && presets && selectedPreset) {
        return (
            <FeePresetPicker
                scope={scope}
                presets={presets}
                selectedPreset={selectedPreset}
                onPresetChange={onPresetChange}
                accessory={accessory}
            />
        )
    }

    return (
        <SingleFeeRow
            scope={scope}
            selectedPreset={selectedPreset}
            isLoading={isLoading}
            accessory={accessory}
        />
    )
}
