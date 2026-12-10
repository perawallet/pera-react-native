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
import { PWButton, PWDialog, PWText, PWView } from '@components/core'
import { InfoCallout } from '@components/InfoCallout'
import { useLanguage } from '@hooks/useLanguage'
import { useAccountKeyMissingNotice } from './useAccountKeyMissingNotice'
import { useStyles } from './styles'

export type AccountKeyMissingNoticeProps = {
    account: WalletAccount
}

/** Renders nothing unless the boot reconciliation found `account`'s key gone, so call sites can mount it unconditionally. */
export const AccountKeyMissingNotice = ({
    account,
}: AccountKeyMissingNoticeProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        isKeyMissing,
        isConfirmVisible,
        handleOpenConfirm,
        handleCloseConfirm,
        handleRemoveAndRestore,
    } = useAccountKeyMissingNotice(account)

    if (!isKeyMissing) return null

    return (
        <PWView style={styles.container}>
            <InfoCallout
                icon='warning'
                iconVariant='warning'
                title={t('account_recovery.key_missing.title')}
                body={t('account_recovery.key_missing.body')}
                testID='account_key_missing_notice'
            />
            <PWButton
                variant='secondary'
                title={t('account_recovery.key_missing.action')}
                onPress={handleOpenConfirm}
                testID='account_key_missing_action_button'
            />
            <PWDialog
                isVisible={isConfirmVisible}
                title={t('account_recovery.key_missing.confirm_title')}
                onBackdropPress={handleCloseConfirm}
                testID='account_key_missing_confirm_dialog'
                footer={
                    <PWView style={styles.dialogFooter}>
                        <PWButton
                            variant='destructive'
                            title={t(
                                'account_recovery.key_missing.confirm_action',
                            )}
                            onPress={() => void handleRemoveAndRestore()}
                            testID='account_key_missing_confirm_button'
                        />
                        <PWButton
                            variant='secondary'
                            title={t('account_recovery.key_missing.cancel')}
                            onPress={handleCloseConfirm}
                            testID='account_key_missing_cancel_button'
                        />
                    </PWView>
                }
            >
                <PWText>
                    {t('account_recovery.key_missing.confirm_body')}
                </PWText>
            </PWDialog>
        </PWView>
    )
}
