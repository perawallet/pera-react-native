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

import { View } from 'react-native'
import { UIButton } from '../UIButton'
import { UIIcon, type IconName } from '../UIIcon'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UIEmptyStateProps = {
    icon: IconName
    title: string
    body?: string
    actionLabel?: string
    onAction?: () => void
}

export const UIEmptyState = ({
    icon,
    title,
    body,
    actionLabel,
    onAction,
}: UIEmptyStateProps) => {
    const styles = useStyles()

    return (
        <View style={styles.container}>
            <UIIcon
                name={icon}
                size='lg'
                color='textMuted'
            />
            <UIText
                variant='heading'
                align='center'
            >
                {title}
            </UIText>
            {body ? (
                <UIText
                    color='textSecondary'
                    align='center'
                >
                    {body}
                </UIText>
            ) : null}
            {actionLabel && onAction ? (
                <UIButton
                    variant='secondary'
                    title={actionLabel}
                    onPress={onAction}
                />
            ) : null}
        </View>
    )
}
