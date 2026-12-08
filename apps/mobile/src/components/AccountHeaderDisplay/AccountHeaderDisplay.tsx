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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Maybe } from '@perawallet/wallet-core-shared'
import {
    AccountDisplay,
    type AccountDisplayCard,
    type AccountDisplayProps,
} from '@components/AccountDisplay'
import { useStyles } from './styles'
import { useAccountHeaderDisplay } from './useAccountHeaderDisplay'

export type AccountHeaderDisplayProps = {
    account: Maybe<WalletAccount>
    card?: AccountDisplayCard
    showChevron?: boolean
} & Pick<
    AccountDisplayProps,
    'iconProps' | 'chevronProps' | 'textProps' | 'style' | 'testID'
>

/** The account at the top of a screen, as Fund and Home draw it; the caller owns any press. */
export const AccountHeaderDisplay = ({
    account,
    card,
    showChevron = true,
    iconProps,
    chevronProps,
    textProps,
    style,
    testID,
}: AccountHeaderDisplayProps) => {
    const styles = useStyles()
    const { shouldShowSecondaryLabel } = useAccountHeaderDisplay(account)

    return (
        <AccountDisplay
            account={account ?? undefined}
            card={card}
            style={[styles.container, style]}
            showChevron={showChevron}
            shouldShowSecondaryLabel={shouldShowSecondaryLabel}
            iconProps={iconProps}
            chevronProps={chevronProps}
            textProps={textProps}
            testID={testID}
            noBorder
        />
    )
}
