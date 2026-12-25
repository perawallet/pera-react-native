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

import { PWText } from '@components/core/PWText'
import { PWIcon, type IconName } from '@components/core/PWIcon'
import { PWView } from '@components/core/PWView'
import { useStyles } from './styles'
import type { PropsWithChildren } from 'react'

export type PWHeaderProps = {
    title?: string
} & (
    | { leftIcon?: undefined; onLeftPress?: undefined; leftLabel?: undefined }
    | { leftIcon: IconName; onLeftPress: () => void; leftLabel: string }
) &
    (
        | {
              rightIcon?: undefined
              onRightPress?: undefined
              rightLabel?: undefined
          }
        | { rightIcon: IconName; onRightPress: () => void; rightLabel: string }
    ) &
    PropsWithChildren

export const PWHeader = ({
    title,
    leftIcon,
    rightIcon,
    onLeftPress,
    onRightPress,
    leftLabel,
    rightLabel,
    children,
}: PWHeaderProps) => {
    const styles = useStyles()

    return (
        <PWView style={styles.container}>
            <PWView style={styles.iconContainer}>
                {!!leftIcon && (
                    <PWIcon
                        name={leftIcon}
                        onPress={onLeftPress}
                        accessibilityLabel={leftLabel}
                    />
                )}
            </PWView>
            <PWView style={styles.childContainer}>
                {children}
                {!!title && (
                    <PWText
                        variant='h4'
                        style={styles.title}
                    >
                        {title}
                    </PWText>
                )}
            </PWView>
            <PWView style={styles.iconContainer}>
                {!!rightIcon && (
                    <PWIcon
                        name={rightIcon}
                        onPress={onRightPress}
                        accessibilityLabel={rightLabel}
                    />
                )}
            </PWView>
        </PWView>
    )
}
