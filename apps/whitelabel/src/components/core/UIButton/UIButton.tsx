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
import { ActivityIndicator, TouchableOpacity } from 'react-native'
import type { ColorRole } from '../../../brand/types'
import { UIIcon, type IconName } from '../UIIcon'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UIButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'

export type UIButtonProps = {
    title: string
    onPress: () => void
    variant?: UIButtonVariant
    icon?: IconName
    isLoading?: boolean
    isDisabled?: boolean
    testID?: string
}

const CONTENT_COLOR: Record<UIButtonVariant, ColorRole> = {
    primary: 'onPrimary',
    secondary: 'textPrimary',
    ghost: 'primary',
    destructive: 'onPrimary',
}

export const UIButton = ({
    title,
    onPress,
    variant = 'primary',
    icon,
    isLoading = false,
    isDisabled = false,
    testID,
}: UIButtonProps) => {
    const { theme } = useTheme()
    const styles = useStyles({ variant, isInactive: isLoading || isDisabled })
    const isInactive = isLoading || isDisabled
    const contentColor = CONTENT_COLOR[variant]

    return (
        <TouchableOpacity
            style={styles.button}
            onPress={isInactive ? undefined : onPress}
            disabled={isInactive}
            accessibilityRole='button'
            accessibilityLabel={title}
            accessibilityState={{ disabled: isInactive, busy: isLoading }}
            testID={testID}
        >
            {isLoading ? (
                <ActivityIndicator color={theme.colors[contentColor]} />
            ) : (
                <>
                    {icon ? (
                        <UIIcon
                            name={icon}
                            size='sm'
                            color={contentColor}
                        />
                    ) : null}
                    <UIText
                        variant='bodyStrong'
                        color={contentColor}
                    >
                        {title}
                    </UIText>
                </>
            )}
        </TouchableOpacity>
    )
}
