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

import React from 'react'
import { EmptyState } from '@components/EmptyState'
import { useLanguage } from '@hooks/useLanguage'

type NftEmptyStateProps = {
    /** Says opt-in is Algorand-only and other networks' NFTs arrive on their own. */
    isMultiChain?: boolean
    /** Set when none of the account's networks shows NFTs: says so instead of "no NFTs yet". */
    unsupportedNetworkNames?: string
    /**
     * Hides the opt-in CTA when omitted. Unsignable accounts can't sign
     * opt-in transactions, so the button would be a dead-end.
     */
    onOptInPress?: () => void
}

export const NftEmptyState = ({
    isMultiChain = false,
    unsupportedNetworkNames,
    onOptInPress,
}: NftEmptyStateProps) => {
    const { t } = useLanguage()

    if (unsupportedNetworkNames !== undefined) {
        return (
            <EmptyState
                visual='nfts'
                placement='tab'
                title={t('account_details.nfts.empty_title')}
                body={t('account_details.nfts.empty_body_unsupported', {
                    chains: unsupportedNetworkNames,
                })}
            />
        )
    }

    return (
        <EmptyState
            visual='nfts'
            placement='tab'
            title={t('account_details.nfts.empty_title')}
            body={
                isMultiChain
                    ? t('account_details.nfts.empty_body_multichain')
                    : t('account_details.nfts.empty_body')
            }
            action={
                onOptInPress
                    ? {
                          label: isMultiChain
                              ? t('account_details.nfts.empty_optin_algorand')
                              : t('account_details.nfts.empty_optin'),
                          icon: 'plus',
                          onPress: onOptInPress,
                          testID: 'nfts_empty_opt_in_button',
                      }
                    : undefined
            }
        />
    )
}
