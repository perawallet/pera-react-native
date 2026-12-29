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
import type { AccountAutoFunding } from '../../hooks'
import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useLanguage } from '@hooks/useLanguage'
import { useRemoveFundingAccountContent } from './useRemoveFundingAccountContent'

export type RemoveFundingAccountContentProps = {
    account: WalletAccount
    autoFunding: AccountAutoFunding
    /** Goes on with the removal, with auto funding stopped or left on. */
    onContinue: () => void
    onCancel: () => void
}

/** Asks about auto funding before an account a card draws from is removed. */
export const RemoveFundingAccountContent = ({
    account,
    autoFunding: { scopes, unreadScopes },
    onContinue,
    onCancel,
}: RemoveFundingAccountContentProps) => {
    const { t } = useLanguage()
    const { isStopping, networkToSwitchTo, isUnread, handleStopAndContinue } =
        useRemoveFundingAccountContent({
            account,
            scopes,
            unreadScopes,
            onContinue,
        })

    const title = t(
        isUnread
            ? 'peraCard.remove_funding_account.unchecked_title'
            : 'peraCard.remove_funding_account.title',
    )

    if (networkToSwitchTo !== undefined) {
        return (
            <ConfirmActionContent
                icon='info'
                iconVariant='error'
                title={title}
                message={t(
                    isUnread
                        ? 'peraCard.remove_funding_account.other_network_unchecked_body'
                        : 'peraCard.remove_funding_account.other_network_body',
                    { network: networkToSwitchTo },
                )}
                confirmLabel={t('peraCard.remove_funding_account.cancel')}
                tertiaryLabel={t(
                    'peraCard.remove_funding_account.remove_anyway',
                )}
                buttonPaddingStyle='dense'
                confirmTestID='remove_funding_account_cancel_button'
                tertiaryTestID='remove_funding_account_anyway_button'
                onConfirm={onCancel}
                onTertiary={onContinue}
            />
        )
    }

    return (
        <ConfirmActionContent
            icon='info'
            iconVariant='error'
            title={title}
            message={t(
                isUnread
                    ? 'peraCard.remove_funding_account.unchecked_body'
                    : 'peraCard.remove_funding_account.body',
            )}
            confirmLabel={t('peraCard.remove_funding_account.confirm')}
            cancelLabel={t('peraCard.remove_funding_account.cancel')}
            tertiaryLabel={t('peraCard.remove_funding_account.remove_anyway')}
            buttonPaddingStyle='dense'
            pendingAction={isStopping ? 'confirm' : undefined}
            confirmTestID='remove_funding_account_stop_button'
            cancelTestID='remove_funding_account_cancel_button'
            tertiaryTestID='remove_funding_account_anyway_button'
            onConfirm={() => void handleStopAndContinue()}
            onCancel={onCancel}
            onTertiary={onContinue}
        />
    )
}
