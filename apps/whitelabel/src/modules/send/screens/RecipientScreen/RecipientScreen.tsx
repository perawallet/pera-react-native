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

import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import {
    UIBanner,
    UIButton,
    UIScreen,
    UITextInput,
    UIView,
} from '@components/core'
import { useT } from '../../../../i18n'
import { AddressPoisoningSheet } from '../../components/AddressPoisoningSheet'
import { QRScanSheet } from '../../components/QRScanSheet'
import type { RecipientError } from '../../utils/validateRecipient'
import { useStyles } from './styles'
import { useRecipientScreen } from './useRecipientScreen'

const RECIPIENT_ERROR_COPY: Record<RecipientError, I18nKey> = {
    invalid: i18nKey('send.recipient.errors.invalid'),
    self: i18nKey('send.recipient.errors.self'),
}

export const RecipientScreen = () => {
    const t = useT()
    const styles = useStyles()
    const {
        chainId,
        input,
        setInput,
        error,
        paste,
        isScannerOpen,
        openScanner,
        closeScanner,
        handleScanned,
        next,
        isScreening,
        scanError,
        poisoningReview,
        decidePoisoning,
        goBack,
    } = useRecipientScreen()
    const chain = chainId ? (chainDisplayNameOf(chainId) ?? chainId) : ''
    const scanErrorBody =
        scanError?.kind === 'other-chain'
            ? t('send.scan.other_chain', {
                  chain:
                      chainDisplayNameOf(scanError.chainId) ??
                      scanError.chainId,
              })
            : t('send.scan.no_address')

    return (
        <UIScreen
            title={t('send.recipient.title')}
            onBack={goBack}
            backLabel={t('common.back')}
            isScrollable
            footer={
                <UIButton
                    title={t('send.recipient.continue')}
                    onPress={() => void next()}
                    isDisabled={!input.trim()}
                    isLoading={isScreening}
                    testID='send-recipient-continue'
                />
            }
        >
            {scanError ? (
                <UIBanner
                    tone='negative'
                    title={t('send.scan.invalid_title')}
                    body={scanErrorBody}
                />
            ) : null}
            <UITextInput
                label={t('send.recipient.label')}
                value={input}
                onChangeText={setInput}
                placeholder={t('send.recipient.placeholder')}
                error={
                    error
                        ? t(RECIPIENT_ERROR_COPY[error], { chain })
                        : undefined
                }
                testID='send-recipient-input'
            />
            <UIView style={styles.actions}>
                <UIButton
                    title={t('send.recipient.paste')}
                    icon='copy'
                    variant='secondary'
                    onPress={() => void paste()}
                    testID='send-recipient-paste'
                />
                <UIButton
                    title={t('send.recipient.scan')}
                    icon='scan'
                    variant='secondary'
                    onPress={openScanner}
                    testID='send-recipient-scan'
                />
            </UIView>
            <QRScanSheet
                isOpen={isScannerOpen}
                onClose={closeScanner}
                onScanned={handleScanned}
            />
            <AddressPoisoningSheet
                review={poisoningReview}
                onDecide={decidePoisoning}
            />
        </UIScreen>
    )
}
