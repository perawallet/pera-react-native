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

import { TouchableOpacity } from 'react-native'
import { UIIcon, type IconName, type UIIconProps } from '../UIIcon'
import { ICON_BUTTON_HIT_SLOP } from './constants'

export type UIIconButtonProps = {
    icon: IconName
    onPress: () => void
    accessibilityLabel: string
    size?: UIIconProps['size']
    testID?: string
}

export const UIIconButton = ({
    icon,
    onPress,
    accessibilityLabel,
    size,
    testID,
}: UIIconButtonProps) => (
    <TouchableOpacity
        onPress={onPress}
        accessibilityRole='button'
        accessibilityLabel={accessibilityLabel}
        hitSlop={ICON_BUTTON_HIT_SLOP}
        testID={testID}
    >
        <UIIcon
            name={icon}
            size={size}
        />
    </TouchableOpacity>
)
