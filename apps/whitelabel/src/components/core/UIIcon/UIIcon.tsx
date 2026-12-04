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

import { useTheme } from '@rneui/themed'
import type { ColorRole } from '../../../brand/types'
import { ICON_SIZE } from './constants'
import { ICON_MAP, type IconName } from './iconMap'

export type UIIconProps = {
    name: IconName
    size?: keyof typeof ICON_SIZE
    color?: ColorRole
}

export const UIIcon = ({
    name,
    size = 'md',
    color = 'textPrimary',
}: UIIconProps) => {
    const { theme } = useTheme()
    const Icon = ICON_MAP[name]
    const dimension = ICON_SIZE[size]

    return (
        <Icon
            width={dimension}
            height={dimension}
            color={theme.colors[color]}
            testID={`ui-icon-${name}`}
        />
    )
}
