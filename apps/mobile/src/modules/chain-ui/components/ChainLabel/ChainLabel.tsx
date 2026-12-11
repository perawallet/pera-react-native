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

import type { StyleProp, ViewStyle } from 'react-native'
import { useTheme } from '@rneui/themed'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    getIconPixelSize,
    PWBadge,
    PWText,
    PWView,
    type PWIconSize,
} from '@components/core'
import type { FontWeight, TypographyVariant } from '@theme/typography'
import { ChainIcon } from '../ChainIcon'
import { useChainLabel } from './useChainLabel'
import { useStyles } from './styles'

type ChainLabelSize = {
    /** A token, or pixels where the design falls between tokens. */
    icon: PWIconSize | number
    text: TypographyVariant
    weight?: FontWeight
}

// The logo spans the label's line, so it reads as a logo rather than a dot.
const SIZES = {
    sm: { icon: 20, text: 'body' },
    md: { icon: 'md', text: 'bodyLarge' },
    // The nav-bar subtitle: 13/20 regular beside a 20px logo.
    title: { icon: 20, text: 'footnoteMedium', weight: 400 },
} satisfies Record<string, ChainLabelSize>

export type ChainLabelProps = {
    chainId: ChainId
    size?: keyof typeof SIZES
    /** Replaces "<Chain> network", e.g. the chain name alone under a Networks heading. */
    label?: string
    /** Adds the TestNet badge after the name. */
    isTestnet?: boolean
    /** Main text color, where the network is the row's subject or value. */
    isLabelProminent?: boolean
    style?: StyleProp<ViewStyle>
    testID?: string
}

export const ChainLabel = ({
    chainId,
    size = 'sm',
    label: labelOverride,
    isTestnet = false,
    isLabelProminent = false,
    style,
    testID,
}: ChainLabelProps) => {
    const styles = useStyles()
    const { theme } = useTheme()
    const { label, testnetBadgeLabel } = useChainLabel(chainId, {
        label: labelOverride,
        isTestnet,
    })
    const { icon, text, weight }: ChainLabelSize = SIZES[size]

    return (
        <PWView
            style={[styles.container, style]}
            testID={testID ?? `chain_label_${chainId}`}
        >
            <ChainIcon
                chainId={chainId}
                size={
                    typeof icon === 'number'
                        ? icon
                        : getIconPixelSize(theme, icon)
                }
            />
            <PWText
                variant={text}
                weight={weight}
                style={[
                    styles.label,
                    isLabelProminent && styles.prominentLabel,
                ]}
                numberOfLines={1}
            >
                {label}
            </PWText>
            {testnetBadgeLabel && (
                <PWBadge
                    variant='testnet'
                    value={testnetBadgeLabel}
                    containerStyle={styles.testnetBadge}
                />
            )}
        </PWView>
    )
}
