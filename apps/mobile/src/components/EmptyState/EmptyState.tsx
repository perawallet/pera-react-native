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

import type { ReactNode } from 'react'
import type { ViewStyle } from 'react-native'
import {
    PWButton,
    PWView,
    type IconName,
    type PWViewProps,
} from '@components/core'
import { EmptyView, type EmptyViewPlacement } from '@components/EmptyView'
import { useStyles } from './styles'
import { EMPTY_STATE_VISUALS, type EmptyStateVisualName } from './visuals'

export type EmptyStatePlacement = EmptyViewPlacement

export type EmptyStateAction = {
    label: string
    onPress: () => void
    icon?: IconName
    isLoading?: boolean
    testID?: string
}

export type EmptyStateProps = {
    visual: EmptyStateVisualName
    title: string
    body: string
    placement: EmptyStatePlacement
    /** The one primary button: the obvious next step. */
    action?: EmptyStateAction
    /** Shown under `action` as secondary buttons. */
    secondaryActions?: EmptyStateAction[]
    isLoading?: boolean
    loadingView?: ReactNode
    loadingStyle?: ViewStyle
    /** Positions the state in its parent only (flex, margins). */
    style?: PWViewProps['style']
    testID?: string
}

export const EmptyState = ({
    visual,
    title,
    body,
    placement,
    action,
    secondaryActions,
    isLoading,
    loadingView,
    loadingStyle,
    style,
    testID,
}: EmptyStateProps) => {
    const styles = useStyles()
    const source = EMPTY_STATE_VISUALS[visual]
    const hasActions = !!action || !!secondaryActions?.length

    return (
        <EmptyView
            {...('icon' in source
                ? { icon: source.icon }
                : { illustration: source.illustration })}
            title={title}
            body={body}
            placement={placement}
            shouldTruncateBody={false}
            isLoading={isLoading}
            loadingView={loadingView}
            loadingStyle={loadingStyle}
            style={style}
            testID={testID}
            button={
                hasActions ? (
                    <PWView style={styles.actions}>
                        {!!action && (
                            <PWButton
                                title={action.label}
                                icon={action.icon}
                                variant='primary'
                                onPress={action.onPress}
                                isLoading={action.isLoading}
                                testID={action.testID}
                            />
                        )}
                        {secondaryActions?.map(secondary => (
                            <PWButton
                                key={secondary.label}
                                title={secondary.label}
                                icon={secondary.icon}
                                variant='secondary'
                                onPress={secondary.onPress}
                                isLoading={secondary.isLoading}
                                testID={secondary.testID}
                            />
                        ))}
                    </PWView>
                ) : undefined
            }
        />
    )
}
