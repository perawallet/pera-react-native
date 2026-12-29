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

import { useCallback, useState } from 'react'

type UseFeePresetPickerResult = {
    isExpanded: boolean
    toggleExpanded: () => void
    selectPreset: (presetId: string) => void
}

// Local state, not a store: each review mounts closed, while the chosen preset
// already persists in the send-funds store.
export const useFeePresetPicker = (
    onPresetChange: (presetId: string) => void,
): UseFeePresetPickerResult => {
    const [isExpanded, setIsExpanded] = useState(false)

    const toggleExpanded = useCallback(() => {
        setIsExpanded(current => !current)
    }, [])

    const selectPreset = useCallback(
        (presetId: string) => {
            onPresetChange(presetId)
            setIsExpanded(false)
        },
        [onPresetChange],
    )

    return { isExpanded, toggleExpanded, selectPreset }
}
