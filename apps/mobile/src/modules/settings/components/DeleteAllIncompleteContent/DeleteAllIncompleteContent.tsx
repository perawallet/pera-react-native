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

import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useLanguage } from '@hooks/useLanguage'
import type { LeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'
import { useDeleteAllIncompleteContent } from './useDeleteAllIncompleteContent'

export type DeleteAllIncompleteContentProps = {
    retry: LeftoverDataRetry
}

export const DeleteAllIncompleteContent = ({
    retry,
}: DeleteAllIncompleteContentProps) => {
    const { t } = useLanguage()
    const { status, handleRetry, handleClose } =
        useDeleteAllIncompleteContent(retry)

    if (status === 'cleared') {
        return (
            <ConfirmActionContent
                icon='check'
                iconVariant='positive'
                title={t('settings.main.remove_success_title')}
                confirmLabel={t('common.close.label')}
                onConfirm={handleClose}
                testID='settings_delete_all_incomplete_bottom_sheet'
                confirmTestID='settings_delete_all_incomplete_close_button'
            />
        )
    }

    return (
        <ConfirmActionContent
            icon='info'
            iconVariant='error'
            title={t('settings.main.remove_incomplete_title')}
            message={t(
                status === 'failed'
                    ? 'settings.main.remove_incomplete_failed_message'
                    : 'settings.main.remove_incomplete_message',
            )}
            confirmLabel={t('common.retry.label')}
            onConfirm={() => void handleRetry()}
            cancelLabel={t('common.close.label')}
            onCancel={handleClose}
            pendingAction={status === 'retrying' ? 'confirm' : undefined}
            testID='settings_delete_all_incomplete_bottom_sheet'
            confirmTestID='settings_delete_all_incomplete_retry_button'
            cancelTestID='settings_delete_all_incomplete_close_button'
        />
    )
}
