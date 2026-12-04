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
import { PWButton, PWInput, PWScreen, PWView } from '@components/core'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { formatAssetAmount } from '../../utils/assets'
import { usePqEnterpriseSendScreen } from './usePqEnterpriseSendScreen'
import { useStyles } from './styles'

export const PqEnterpriseSendScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const screen = usePqEnterpriseSendScreen()

    return (
        <PWScreen
            footer={
                <PWButton
                    testID='pq_enterprise_request_transfer_button'
                    variant='primary'
                    title={t('pq_enterprise.send.request_button')}
                    onPress={() => void screen.handleSend()}
                    isDisabled={!screen.canSend}
                    isLoading={screen.isSending}
                />
            }
        >
            <ScreenHeader
                title={t('pq_enterprise.send.title')}
                description={
                    screen.balance
                        ? t('pq_enterprise.send.available', {
                              amount: formatAssetAmount(
                                  screen.balance.amount,
                                  screen.balance.decimals,
                                  screen.balance.asset,
                              ),
                          })
                        : undefined
                }
            />
            <PWView style={styles.fields}>
                <PWInput
                    testID='pq_enterprise_destination_input'
                    label={t('pq_enterprise.send.destination_label')}
                    value={screen.destination}
                    onChangeText={screen.setDestination}
                    autoCapitalize='none'
                    autoCorrect={false}
                />
                <PWInput
                    testID='pq_enterprise_amount_input'
                    label={t('pq_enterprise.send.amount_label')}
                    value={screen.amountText}
                    onChangeText={screen.setAmountText}
                    keyboardType='decimal-pad'
                />
            </PWView>
        </PWScreen>
    )
}
