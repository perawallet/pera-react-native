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
import type { PeraArbitraryDataMessage } from '@perawallet/wallet-core-signing'
import {
    findAccountByAddressOn,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { AccountDisplay } from '@components/AccountDisplay'
import { useLanguage } from '@hooks/useLanguage'
import { ArbitraryDataContent } from '../ArbitraryDataContent'
import { useStyles } from './styles'

export type MultipleArbitrarySignRequestViewProps = {
    requests: PeraArbitraryDataMessage[]
    onDetailsPress: (message: PeraArbitraryDataMessage) => void
}

export const MultipleArbitrarySignRequestView = ({
    requests,
    onDetailsPress,
}: MultipleArbitrarySignRequestViewProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const accounts = useAllAccounts()

    return (
        <PWView style={styles.contentContainer}>
            {requests.map((request, index) => (
                <PWView
                    key={index}
                    style={styles.requestContainer}
                >
                    <AccountDisplay
                        account={findAccountByAddressOn(
                            accounts,
                            ALGORAND_CHAIN_ID,
                            request.signer,
                        )}
                        showChevron={false}
                    />
                    <PWText variant='h3'>
                        {t('signing.arbitrary_data_view.body')}
                    </PWText>
                    <ArbitraryDataContent
                        request={request}
                        chainId={ALGORAND_CHAIN_ID}
                    />
                    <PWButton
                        title={t('signing.arbitrary_data_view.show_details')}
                        variant='linkPositive'
                        paddingStyle='none'
                        onPress={() => onDetailsPress(request)}
                        testID={`arbitrary_data_details_${index}`}
                    />
                </PWView>
            ))}
        </PWView>
    )
}
