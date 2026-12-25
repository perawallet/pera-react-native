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

import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'
import { useAssetNotificationButton } from './useAssetNotificationButton'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    PWRoundIcon,
    PWTouchableOpacity,
    type PWTouchableOpacityProps,
} from '@components/core'

export type AssetNotificationButtonProps = {
    assetId: string
    scope: ChainScope
    isNotificationsEnabled?: boolean
} & Omit<PWTouchableOpacityProps, 'onPress'>

export const AssetNotificationButton = ({
    assetId,
    scope,
    isNotificationsEnabled,
    style,
    ...rest
}: AssetNotificationButtonProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        handleToggleNotifications,
        isVisible,
        isDisabled,
        isUnavailableOnNetwork,
    } = useAssetNotificationButton(assetId, isNotificationsEnabled, scope)

    if (!isVisible) return null

    return (
        <PWTouchableOpacity
            testID='asset_notification_button'
            onPress={handleToggleNotifications}
            // Unavailable stays tappable so the press can explain why —
            // only the visual disabled state applies.
            disabled={isDisabled && !isUnavailableOnNetwork}
            style={[isUnavailableOnNetwork && styles.unavailable, style]}
            {...rest}
            accessibilityRole='button'
            accessibilityLabel={t(
                isNotificationsEnabled
                    ? 'account_options.mute_notifications'
                    : 'account_options.unmute_notifications',
            )}
        >
            <PWRoundIcon
                icon={isNotificationsEnabled ? 'bell' : 'bell-off'}
                size='sm'
                style={styles.icon}
            />
        </PWTouchableOpacity>
    )
}
