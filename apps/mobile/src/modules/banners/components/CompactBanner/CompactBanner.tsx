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

import Animated from 'react-native-reanimated'
import type { Banner } from '@perawallet/wallet-core-banners'
import { PWIcon, PWText, PWTouchableOpacity, PWView } from '@components/core'
import { BannerIcon } from '../BannerIcon'
import { useStyles } from './styles'
import { useCompactBanner } from './useCompactBanner'
import { getCompactText } from './utils'

export type CompactBannerProps = {
    primary: Banner
    additionalCount: number
    onPress: () => void
    testID?: string
}

export const CompactBanner = ({
    primary,
    additionalCount,
    onPress,
    testID = 'compact_banner',
}: CompactBannerProps) => {
    const styles = useStyles()
    const text = getCompactText(primary)

    const { pulseStyle } = useCompactBanner()

    return (
        <PWTouchableOpacity
            onPress={onPress}
            testID={testID}
        >
            <PWView style={styles.container}>
                <PWView style={styles.iconTextGroup}>
                    <BannerIcon
                        type={primary.type}
                        size='md'
                        variant='banner'
                    />
                    <Animated.View style={[styles.textWrapper, pulseStyle]}>
                        <PWText
                            style={styles.text}
                            weight={500}
                            truncate
                        >
                            {text}
                        </PWText>
                    </Animated.View>
                </PWView>
                <PWView style={styles.trailing}>
                    {additionalCount > 0 ? (
                        <PWView
                            style={styles.moreBadge}
                            testID='compact_banner_more_badge'
                        >
                            <PWText style={styles.moreBadgeText}>
                                {`+${additionalCount}`}
                            </PWText>
                        </PWView>
                    ) : null}
                    <PWIcon
                        name='chevron-right'
                        size='md'
                        variant='banner'
                    />
                </PWView>
            </PWView>
        </PWTouchableOpacity>
    )
}
