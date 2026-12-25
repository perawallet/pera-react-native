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
import {
    PWBadge,
    PWIcon,
    type PWIconSize,
    PWText,
    PWTouchableOpacity,
    type PWTouchableOpacityProps,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { DisplayableAsset } from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { AssetIconWithNetwork } from '@components/AssetIconWithNetwork'
import { useAssetItemView } from './useAssetItemView'
import { useStyles } from './styles'

export type AssetItemViewProps = {
    asset: DisplayableAsset
    /** The asset's chain; decides native-ness, and an id that is an address on it shows truncated by that chain's codec. */
    chainId: ChainId
    /** Replaces the asset's name, such as with its cross-chain group's. */
    title?: string
    /** Draws the icon from another asset, such as its cross-chain group's. */
    iconAsset?: { asset: DisplayableAsset; chainId: ChainId }
    /** Right-hand content: balance display (account) or add button (search). */
    right?: ReactNode
    /** Trails the name in the title row, such as the holding's network. */
    titleAccessory?: ReactNode
    /** Replaces the secondary line under the name; the deleted label still wins. */
    subtitle?: ReactNode
    /** A further line under the secondary one, such as the asset's network. */
    footer?: ReactNode
    iconSize?: PWIconSize
    /** Draws the asset's network on its icon. */
    showChainBadge?: boolean
    /** Limits the right-hand content to part of the row, for amounts whose unit has no length cap. */
    shouldCapRightSlot?: boolean
    /** Lines the right-hand content up with the name rather than centring it on the row. */
    shouldTopAlignRight?: boolean
    /** Logo URL forwarded to the asset icon, bypassing Prism optimization. */
    logoUrl?: string
    /** Account-only decorations. Default off so search rows stay clean. */
    showFavorite?: boolean
    showDeletedLabel?: boolean
    /** Marks a holding-level frozen asset (selection contexts). */
    showFrozenBadge?: boolean
    copyableAssetId?: boolean
} & PWTouchableOpacityProps

export const AssetItemView = ({
    asset,
    chainId,
    title,
    iconAsset,
    right,
    titleAccessory,
    subtitle: subtitleOverride,
    footer,
    iconSize = 'xl',
    showChainBadge = false,
    shouldCapRightSlot = false,
    shouldTopAlignRight = false,
    logoUrl,
    showFavorite = false,
    showDeletedLabel = false,
    showFrozenBadge = false,
    copyableAssetId = false,
    onPress,
    style,
    ...rest
}: AssetItemViewProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        isSuspicious,
        isUnverified,
        isDeleted,
        displayName,
        secondaryText,
        verificationIcon,
        iconShape,
        onCopyAssetId,
        handleSuspiciousPress,
    } = useAssetItemView(asset, { copyableAssetId, chainId })

    const isFavorited = showFavorite && asset.peraMetadata?.isFavorited === true
    const showDeleted = showDeletedLabel && isDeleted

    const renderSubtitle = () => {
        if (showDeleted) {
            return (
                <PWText
                    style={styles.deletedLabel}
                    numberOfLines={1}
                    testID='deleted-label'
                >
                    {t('asset.deleted_label')}
                </PWText>
            )
        }
        const secondaryLine = (
            <PWText
                // Account rows (copyableAssetId) have always shown the subtitle at
                // body size, search rows at caption; kept as-is when the copy
                // long-press moved from the subtitle text to the whole row.
                variant={copyableAssetId ? 'body' : 'caption'}
                style={styles.subtitle}
                numberOfLines={1}
            >
                {secondaryText}
            </PWText>
        )
        if (!subtitleOverride) return secondaryLine
        // An unvetted token's contract address stays on screen whatever
        // replaces its subtitle.
        return isUnverified ? (
            <>
                {subtitleOverride}
                {secondaryLine}
            </>
        ) : (
            subtitleOverride
        )
    }
    const subtitle = renderSubtitle()

    return (
        <PWTouchableOpacity
            testID={`asset_row_${asset.assetId}`}
            activeOpacity={onPress || onCopyAssetId ? undefined : 1}
            onPress={onPress}
            onLongPress={onCopyAssetId}
            accessibilityHint={
                onCopyAssetId ? t('common.long_press_to_copy') : undefined
            }
            // An accessible row is one VoiceOver element: with nothing to press
            // it would only bury the controls in its slots.
            accessible={!!(onPress || onCopyAssetId)}
            accessibilityActions={
                isSuspicious
                    ? [
                          {
                              name: 'showWarning',
                              label: t(
                                  'asset_details.token_warning.suspicious_title',
                              ),
                          },
                      ]
                    : undefined
            }
            onAccessibilityAction={handleSuspiciousPress}
            {...rest}
            style={[styles.itemContainer, style]}
        >
            <AssetIconWithNetwork
                asset={iconAsset?.asset ?? asset}
                chainId={iconAsset?.chainId ?? chainId}
                logoUrl={logoUrl}
                size={iconSize}
                shape={iconShape}
                networkChainId={showChainBadge ? chainId : undefined}
            />
            <PWView style={styles.infoContainer}>
                <PWView style={styles.titleRow}>
                    <PWText
                        variant='h4'
                        style={
                            isSuspicious
                                ? styles.suspiciousTitle
                                : styles.titleText
                        }
                        ellipsizeMode='tail'
                        numberOfLines={1}
                    >
                        {title ?? displayName}
                    </PWText>
                    {isFavorited ? (
                        <PWIcon
                            name='star-filled'
                            size='xs'
                            variant='favorite'
                            testID='favorite-star-icon'
                        />
                    ) : null}
                    {verificationIcon && isSuspicious ? (
                        <PWTouchableOpacity
                            onPress={handleSuspiciousPress}
                            hitSlop={styles.badgeHitSlop}
                            accessibilityRole='button'
                            accessibilityLabel={t(
                                'asset_details.token_warning.suspicious_title',
                            )}
                            testID={`asset_row_suspicious_${asset.assetId}`}
                        >
                            <PWIcon
                                name={verificationIcon}
                                size='xs'
                            />
                        </PWTouchableOpacity>
                    ) : null}
                    {verificationIcon && !isSuspicious ? (
                        <PWIcon
                            name={verificationIcon}
                            size='xs'
                        />
                    ) : null}
                    {titleAccessory}
                    {showFrozenBadge ? (
                        <PWBadge
                            variant='secondary'
                            value={t('transactions.asset_freeze.frozen')}
                        />
                    ) : null}
                </PWView>
                {subtitle}
                {footer}
            </PWView>
            {right ? (
                <PWView
                    style={[
                        styles.rightSlot,
                        shouldCapRightSlot && styles.rightSlotCapped,
                        shouldTopAlignRight && styles.rightSlotTop,
                    ]}
                >
                    {right}
                </PWView>
            ) : null}
        </PWTouchableOpacity>
    )
}
