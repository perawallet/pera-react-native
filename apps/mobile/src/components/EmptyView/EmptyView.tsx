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

import type { ComponentType, ReactNode } from 'react'
import type { SvgProps } from 'react-native-svg'
import {
    PWIcon,
    type IconName,
    PWText,
    PWView,
    type PWViewProps,
} from '@components/core'
import { LoadingView } from '@components/LoadingView'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import { useStyles } from './styles'
import type { ViewStyle } from 'react-native'

export type EmptyViewPlacement = 'screen' | 'tab' | 'sheet' | 'inline'

export type EmptyViewIllustration = {
    light: ComponentType<SvgProps>
    dark: ComponentType<SvgProps>
}

export type EmptyViewProps = {
    title?: string
    body: string
    icon?: IconName
    /** Shown instead of `icon`; the light or dark artwork follows the app theme. */
    illustration?: EmptyViewIllustration
    /** Where the view sits; `sheet` and `inline` size to their content, because a bottom sheet measures a flex child as zero height. */
    placement?: EmptyViewPlacement
    button?: React.ReactElement<unknown>
    isLoading?: boolean
    loadingView?: ReactNode
    loadingStyle?: ViewStyle
    /** Set false when the body is full-sentence copy the user must read in full; the default 3-line cap ellipsizes anything longer. */
    shouldTruncateBody?: boolean
} & PWViewProps

export const EmptyView = (props: EmptyViewProps) => {
    const {
        title,
        body,
        icon,
        illustration,
        placement = 'screen',
        style,
        button,
        isLoading,
        loadingView,
        loadingStyle,
        shouldTruncateBody = true,
        ...rest
    } = props
    const styles = useStyles({ placement })
    const isDarkMode = useIsDarkMode()

    if (isLoading) {
        if (loadingView) {
            return <>{loadingView}</>
        }
        return (
            <LoadingView
                variant='skeleton'
                size='sm'
                count={5}
                style={loadingStyle}
            />
        )
    }

    return (
        <PWView
            {...rest}
            style={[styles.container, style]}
        >
            <PWView style={styles.content}>
                {!!illustration && (
                    <PWView style={styles.illustrationContainer}>
                        {isDarkMode ? (
                            <illustration.dark
                                width='100%'
                                height='100%'
                            />
                        ) : (
                            <illustration.light
                                width='100%'
                                height='100%'
                            />
                        )}
                    </PWView>
                )}
                {!illustration && !!icon && (
                    <PWView style={styles.iconContainer}>
                        <PWIcon
                            name={icon}
                            variant='secondary'
                            size={
                                placement === 'sheet' || placement === 'inline'
                                    ? 'md'
                                    : 'xl'
                            }
                        />
                    </PWView>
                )}
                {!!title && (
                    <PWText
                        variant='h3'
                        style={styles.titleText}
                        numberOfLines={2}
                        truncate
                    >
                        {title}
                    </PWText>
                )}
                <PWText
                    variant='body'
                    style={styles.text}
                    numberOfLines={shouldTruncateBody ? 3 : undefined}
                    truncate={shouldTruncateBody}
                >
                    {body}
                </PWText>
                {button}
            </PWView>
        </PWView>
    )
}
