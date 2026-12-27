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

import React, { useMemo } from 'react'
import { PWText, PWView } from '@components/core'
import {
    decodeArbitraryDataForDisplay,
    type ArbitraryDataSignRequest,
    type PeraArbitraryDataMessage,
} from '@perawallet/wallet-core-signing'
import { useLanguage } from '@hooks/useLanguage'
import { KeyValueRow } from '@components/KeyValueRow'
import { SignedDataWarning } from '../SignedDataWarning'
import {
    findAccountByAddressOn,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import { AccountDisplay } from '@components/AccountDisplay'
import { useStyles } from './styles'
import { AssetAmount } from '@components/AssetAmount'
import { useNativeAsset } from '@perawallet/wallet-core-assets'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { toPeerDisplayText } from '@utils/peerDisplay'
import { Decimal } from 'decimal.js'

export type ArbitraryDataSigningDetailsViewProps = {
    request: ArbitraryDataSignRequest
    dataMessage: PeraArbitraryDataMessage
}

export const ArbitraryDataSigningDetailsView = ({
    request,
    dataMessage,
}: ArbitraryDataSigningDetailsViewProps) => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const nativeAsset = useNativeAsset(scope)
    const { t } = useLanguage()
    const accounts = useAllAccounts()
    const account = findAccountByAddressOn(
        accounts,
        ALGORAND_CHAIN_ID,
        dataMessage.signer,
    )
    const styles = useStyles()

    // Binary payloads render as a hex dump rather than lossy UTF-8, so the
    // user reviews the actual signed bytes. Memoized: `data` is unbounded
    // dApp input.
    const signedContent = useMemo(
        () =>
            decodeArbitraryDataForDisplay(ALGORAND_CHAIN_ID, dataMessage.data),
        [dataMessage.data],
    )

    return (
        <PWView>
            <PWView style={[styles.section, styles.titleSection]}>
                <PWText style={styles.description}>
                    {t('signing.arbitrary_data_details.description')}
                </PWText>
            </PWView>
            <PWView style={styles.section}>
                <KeyValueRow title={t('signing.arbitrary_data_details.from')}>
                    <AccountDisplay
                        account={account}
                        showChevron={false}
                    />
                </KeyValueRow>
                <KeyValueRow title={t('signing.arbitrary_data_details.to')}>
                    <PWText>
                        {toPeerDisplayText(request?.sourceMetadata?.name) ||
                            t('signing.arbitrary_data_details.unnamed')}
                    </PWText>
                </KeyValueRow>
            </PWView>
            <PWView style={styles.section}>
                <KeyValueRow title={t('signing.arbitrary_data_details.amount')}>
                    <AssetAmount
                        chainId={scope.chainId}
                        asset={nativeAsset}
                        value={new Decimal(0)}
                        showSymbol
                        density='compact'
                        ignorePrivacyMode
                    />
                </KeyValueRow>
                <KeyValueRow title={t('signing.arbitrary_data_details.fee')}>
                    <AssetAmount
                        chainId={scope.chainId}
                        asset={nativeAsset}
                        value={new Decimal(0)}
                        showSymbol
                        density='compact'
                        ignorePrivacyMode
                    />
                </KeyValueRow>
            </PWView>
            <PWView style={styles.section}>
                <KeyValueRow
                    title={t('signing.arbitrary_data_details.message')}
                    verticalAlignment='top'
                >
                    <PWView style={styles.messageValue}>
                        <PWText>{dataMessage.message}</PWText>
                        <PWText
                            variant='captionMedium'
                            style={styles.untrustedNote}
                        >
                            {t(
                                'signing.arbitrary_data_details.message_untrusted_note',
                            )}
                        </PWText>
                    </PWView>
                </KeyValueRow>
                <KeyValueRow
                    title={t('signing.arbitrary_data_details.data')}
                    verticalAlignment='top'
                >
                    {signedContent.kind === 'text' ? (
                        <PWText style={styles.data}>
                            {signedContent.text}
                        </PWText>
                    ) : (
                        <PWText
                            variant='mono'
                            style={styles.data}
                        >
                            {signedContent.hex}
                        </PWText>
                    )}
                </KeyValueRow>
                {signedContent.kind === 'hex' && <SignedDataWarning />}
            </PWView>
        </PWView>
    )
}
