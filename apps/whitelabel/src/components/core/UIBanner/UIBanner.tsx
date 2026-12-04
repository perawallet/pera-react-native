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

import { TouchableOpacity, View } from 'react-native'
import type { ColorRole } from '../../../brand/types'
import { UIIcon, type IconName } from '../UIIcon'
import { UIText } from '../UIText'
import { BANNER_ACTION_HIT_SLOP } from './constants'
import { useStyles } from './styles'

export type UIBannerTone = 'info' | 'warning' | 'negative'

export type UIBannerProps = {
    tone: UIBannerTone
    title: string
    body?: string
    actionLabel?: string
    onAction?: () => void
}

const TONE_ICON: Record<UIBannerTone, IconName> = {
    info: 'info',
    warning: 'alert-triangle',
    negative: 'alert-triangle',
}

const TONE_COLOR: Record<UIBannerTone, ColorRole> = {
    info: 'primary',
    warning: 'warning',
    negative: 'negative',
}

export const UIBanner = ({
    tone,
    title,
    body,
    actionLabel,
    onAction,
}: UIBannerProps) => {
    const styles = useStyles({ accent: TONE_COLOR[tone] })

    return (
        <View
            style={styles.banner}
            accessibilityRole='alert'
        >
            <UIIcon
                name={TONE_ICON[tone]}
                color={TONE_COLOR[tone]}
            />
            <View style={styles.text}>
                <UIText variant='bodyStrong'>{title}</UIText>
                {body ? (
                    <UIText
                        variant='caption'
                        color='textSecondary'
                    >
                        {body}
                    </UIText>
                ) : null}
                {actionLabel && onAction ? (
                    <TouchableOpacity
                        onPress={onAction}
                        hitSlop={BANNER_ACTION_HIT_SLOP}
                        accessibilityRole='link'
                    >
                        <UIText
                            variant='bodyStrong'
                            color='primary'
                        >
                            {actionLabel}
                        </UIText>
                    </TouchableOpacity>
                ) : null}
            </View>
        </View>
    )
}
