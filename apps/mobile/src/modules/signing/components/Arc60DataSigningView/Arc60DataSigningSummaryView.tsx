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

import { PWButton, PWText, PWView } from '@components/core'
import type {
    AuthDataSignRequest,
    ParsedAuthData,
} from '@perawallet/wallet-core-signing'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import { AccountDisplay } from '@components/AccountDisplay'
import { useLanguage } from '@hooks/useLanguage'
import { ReviewDetailRow } from '../ReviewDetailRow'
import { useSummaryViewStyles } from './styles'

export type Arc60DataSigningSummaryViewProps = {
    request: AuthDataSignRequest
    account: Optional<WalletAccount>
    parsed: ParsedAuthData
    onDetailsPress: () => void
}

export const Arc60DataSigningSummaryView = ({
    request,
    account,
    parsed,
    onDetailsPress,
}: Arc60DataSigningSummaryViewProps) => {
    const styles = useSummaryViewStyles()
    const { t } = useLanguage()

    const siwx = parsed.type === 'siwx' ? parsed.siwx : undefined
    // A rekeyed account signs in with its auth account's key, so the account
    // shown as signing is not the one being signed in.
    const otherAddress =
        siwx && siwx.address !== request.authData.signer
            ? siwx.address
            : undefined

    return (
        <PWView style={styles.container}>
            <PWView style={styles.messageContainer}>
                <PWText
                    variant='h2'
                    style={styles.title}
                >
                    {t('signing.arc60_view.title')}
                </PWText>
                <PWText
                    variant='body'
                    style={styles.description}
                >
                    {t('signing.arc60_view.description')}
                </PWText>
                <PWView style={styles.rows}>
                    <ReviewDetailRow
                        label={t('signing.sign_in.domain')}
                        testID='arc60_domain'
                    >
                        <PWText style={styles.rowValue}>
                            {request.authData.domain}
                        </PWText>
                    </ReviewDetailRow>
                    {!!otherAddress && (
                        <ReviewDetailRow
                            label={t('signing.sign_in.address')}
                            testID='arc60_address'
                        >
                            <PWText style={styles.rowValue}>
                                {otherAddress}
                            </PWText>
                        </ReviewDetailRow>
                    )}
                </PWView>
                {!!siwx?.statement && (
                    <PWView style={styles.statementContainer}>
                        <PWText
                            variant='caption'
                            style={styles.statementLabel}
                        >
                            {t('signing.arc60_view.siwa_statement')}
                        </PWText>
                        <PWText variant='body'>{siwx.statement}</PWText>
                    </PWView>
                )}
                {!!account && (
                    <PWView style={styles.accountContainer}>
                        <PWText style={styles.onBehalfOf}>
                            {t('signing.arc60_view.on_behalf_of')}
                        </PWText>
                        <AccountDisplay
                            account={account}
                            showChevron={false}
                        />
                    </PWView>
                )}
            </PWView>
            <PWView style={styles.detailsContainer}>
                <PWButton
                    title={t('signing.arc60_view.show_details')}
                    variant='linkPositive'
                    paddingStyle='dense'
                    onPress={onDetailsPress}
                    testID='arc60_show_details'
                />
            </PWView>
        </PWView>
    )
}
