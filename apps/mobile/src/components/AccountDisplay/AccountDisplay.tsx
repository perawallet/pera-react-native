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
import { useTheme } from '@rneui/themed'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    PWIcon,
    type PWIconBaseProps,
    PWImage,
    PWText,
    type PWTextProps,
    PWView,
    type PWViewProps,
} from '@components/core'
import peraCardImage from '@assets/images/pera-card.png'
import { useStyles } from './styles'
import { useAccountDisplay } from './useAccountDisplay'

import { AccountIcon, type AccountIconProps } from '@components/AccountIcon'
import { AvatarBadge } from '@components/AvatarBadge'
import { ChainAvatarBadge } from '@modules/chain-ui/icon'

/** Pera Card identity rendered in place of an account (header trigger). */
export type AccountDisplayCard = {
    /** Primary label, e.g. "Pera Card". */
    title: string
    /** Secondary label, e.g. "Linked to Main account". */
    subtitle: string
}

export type AccountDisplayProps = {
    account?: WalletAccount
    /**
     * When set, render the Pera Card presentation (card art + title/subtitle)
     * instead of an account. Takes precedence over `account`.
     */
    card?: AccountDisplayCard
    iconProps?: Omit<AccountIconProps, 'account'>
    textProps?: PWTextProps
    chevronProps?: Partial<PWIconBaseProps>
    showChevron?: boolean
    noBorder?: boolean
    compact?: boolean
    /**
     * When set, accounts shown by their truncated address (no custom name or
     * name-service name) display the account type on the secondary line instead.
     */
    showAccountType?: boolean
    /** Shows the account type on the secondary line even for a named account, in place of its address or name-service name. */
    alwaysShowAccountType?: boolean
    /** The chain whose name and address to show; defaults to the account's first registered chain. */
    chainId?: ChainId
    /** Pins the displayed chain's icon to the avatar's bottom-left corner, clear of the backup badge. */
    showChainBadge?: boolean
    /** Hides the backup warning in contexts where the account is only a transfer participant. */
    hideBackupBadge?: boolean
    /** Rendered after the secondary label, on the line under the name; never on the name's line. */
    badges?: ReactNode
    /** Replaces the secondary label on the line under the name, e.g. with the network the account is on. */
    secondaryContent?: ReactNode
    /** False drops the address, name-service name or type under the name; `badges` and `secondaryContent` still show. */
    shouldShowSecondaryLabel?: boolean
    /** Content for the avatar's bottom-right corner, drawn in the shared AvatarBadge. The backup warning is not shown with it. */
    avatarBadge?: ReactNode
} & PWViewProps

export const AccountDisplay = ({
    account,
    card,
    iconProps,
    chevronProps,
    showChevron = true,
    textProps,
    noBorder,
    compact = false,
    showAccountType = false,
    alwaysShowAccountType = false,
    chainId,
    showChainBadge = false,
    hideBackupBadge = false,
    badges,
    secondaryContent,
    shouldShowSecondaryLabel = true,
    avatarBadge,
    ...rest
}: AccountDisplayProps) => {
    const { theme } = useTheme()
    const styles = useStyles({ noBorder })
    const iconSize = iconProps?.size ?? 'xl'
    const {
        chainId: resolvedChainId,
        displayName,
        isNameAddress,
        secondaryText,
        renderSecondary: hasSecondaryLabel,
        showTypeAsSecondary,
        showBackupBadge,
    } = useAccountDisplay({
        account,
        compact,
        showAccountType,
        alwaysShowAccountType,
        iconSize,
        chainId,
    })
    const renderSecondary = shouldShowSecondaryLabel && hasSecondaryLabel

    if (card) {
        return (
            <PWView
                {...rest}
                style={[styles.container, rest.style]}
            >
                <PWImage
                    source={peraCardImage}
                    style={styles.cardThumb}
                    resizeMode='cover'
                />
                <PWView style={styles.textContainer}>
                    <PWText
                        style={textProps?.style ?? styles.text}
                        variant={textProps?.variant ?? 'bodyLarge'}
                        weight={textProps?.variant ? undefined : 500}
                        numberOfLines={1}
                    >
                        {card.title}
                    </PWText>
                    <PWText
                        style={styles.addressText}
                        variant='body'
                        numberOfLines={1}
                    >
                        {card.subtitle}
                    </PWText>
                </PWView>
                {showChevron && (
                    <PWIcon
                        variant='secondary'
                        name='chevron-down'
                        {...chevronProps}
                    />
                )}
            </PWView>
        )
    }

    return (
        <PWView
            {...rest}
            style={[styles.container, rest.style]}
        >
            {!!account && (
                <PWView>
                    {/* AccountIcon reads the legacy chain's account presentation adapter. */}
                    <AccountIcon
                        account={account}
                        size='xl'
                        color={theme.colors.textMain}
                        {...iconProps}
                    />
                    {showChainBadge && (
                        <ChainAvatarBadge
                            chainId={resolvedChainId}
                            corner='left'
                        />
                    )}
                    {!!avatarBadge && (
                        <PWView
                            style={[
                                styles.avatarBadge,
                                styles.customAvatarBadge,
                            ]}
                            testID='account_avatar_badge'
                        >
                            <AvatarBadge>{avatarBadge}</AvatarBadge>
                        </PWView>
                    )}
                    {!avatarBadge && !hideBackupBadge && showBackupBadge && (
                        <PWView
                            style={styles.avatarBadge}
                            testID='account_backup_badge'
                        >
                            <PWIcon
                                name='warning'
                                variant='error'
                                size='sm'
                            />
                        </PWView>
                    )}
                </PWView>
            )}
            <PWView style={styles.textContainer}>
                {!compact && (
                    <PWText
                        style={textProps?.style ?? styles.text}
                        variant={textProps?.variant ?? 'bodyLarge'}
                        weight={textProps?.variant ? undefined : 500}
                        numberOfLines={1}
                        // An address keeps both ends; a name keeps its start.
                        ellipsizeMode={isNameAddress ? 'middle' : 'tail'}
                    >
                        {displayName}
                    </PWText>
                )}
                {(renderSecondary || !!badges || !!secondaryContent) && (
                    <PWView
                        style={styles.secondaryRow}
                        testID='account_display_secondary_row'
                    >
                        {secondaryContent}
                        {!secondaryContent && renderSecondary && (
                            <PWText
                                style={[
                                    styles.addressText,
                                    styles.secondaryText,
                                ]}
                                variant='body'
                                weight={400}
                                numberOfLines={1}
                                ellipsizeMode={
                                    showTypeAsSecondary ? 'tail' : 'middle'
                                }
                            >
                                {secondaryText}
                            </PWText>
                        )}
                        {badges}
                    </PWView>
                )}
            </PWView>
            {showChevron && (
                <PWIcon
                    variant='secondary'
                    name='chevron-right'
                    {...chevronProps}
                />
            )}
        </PWView>
    )
}
