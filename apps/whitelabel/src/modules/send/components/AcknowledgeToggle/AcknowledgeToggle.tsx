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

import { UIIcon, UIListRow } from '@components/core'

export type AcknowledgeToggleProps = {
    label: string
    isChecked: boolean
    onToggle: () => void
    testID?: string
}

// Its own control, never the Send button's slot: a warning that arrives on a
// background refetch must not swap what a tap already on its way does.
export const AcknowledgeToggle = ({
    label,
    isChecked,
    onToggle,
    testID,
}: AcknowledgeToggleProps) => (
    <UIListRow
        title={label}
        leading={
            <UIIcon
                name='check'
                color={isChecked ? 'primary' : 'border'}
            />
        }
        onPress={onToggle}
        isChecked={isChecked}
        testID={testID}
    />
)
