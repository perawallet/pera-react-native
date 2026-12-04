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

import { useState, type ComponentType } from 'react'
import { Image, View } from 'react-native'
import { SvgXml, type SvgProps } from 'react-native-svg'
import { UIText } from '../UIText'
import { AVATAR_SIZE } from './constants'
import { useStyles } from './styles'

export type UIAvatarProps = {
    /** Bundled art, drawn ahead of any image. */
    icon?: ComponentType<SvgProps>
    uri?: string
    svgXml?: string
    fallbackText: string
    size?: keyof typeof AVATAR_SIZE
}

export const UIAvatar = ({
    icon: Icon,
    uri,
    svgXml,
    fallbackText,
    size = 'md',
}: UIAvatarProps) => {
    const dimension = AVATAR_SIZE[size]
    const styles = useStyles({ dimension })
    const [hasImageFailed, setHasImageFailed] = useState(false)

    if (Icon) {
        return (
            <Icon
                width={dimension}
                height={dimension}
                testID='ui-avatar-icon'
            />
        )
    }

    if (uri && !hasImageFailed) {
        return (
            <Image
                source={{ uri }}
                style={styles.avatar}
                onError={() => setHasImageFailed(true)}
            />
        )
    }

    if (svgXml) {
        return (
            <View style={styles.avatar}>
                <SvgXml
                    xml={svgXml}
                    width={dimension}
                    height={dimension}
                />
            </View>
        )
    }

    return (
        <View style={styles.avatar}>
            <UIText
                variant='bodyStrong'
                color='onPrimary'
            >
                {fallbackText}
            </UIText>
        </View>
    )
}
