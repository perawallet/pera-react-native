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

import type { BackupReviewAction } from '@perawallet/wallet-core-backup'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import type { EmptyStateProps } from '@components/EmptyState'

/** Accounts have review states of their own, so they keep their own screens. */
export type BackupItemKind = 'contact' | 'passkey'

export type BackupItemCopy = {
    emptyVisual: EmptyStateProps['visual']
    unnamedKey: I18nKey
    notBackedUpCountKey: I18nKey
    availableCountKey: I18nKey
    reviewTitleKey: I18nKey
    reviewActionKey: I18nKey
    deviceTitleKey: I18nKey
    deviceSubtitleKey: I18nKey
    addFromBackupTitleKey: I18nKey
    addFromBackupSubtitleKey: I18nKey
    notBackedUpTitleKey: I18nKey
    notBackedUpSubtitleKey: I18nKey
    backUpActionKey: I18nKey
    addActionKey: I18nKey
    reviewEmptyTitleKey: I18nKey
    reviewEmptyBodyKey: I18nKey
    deleteSheetTitleKey: I18nKey
    deleteSheetBodyKey: I18nKey
    backUpDeferredKey: I18nKey
    toastKeys: Record<BackupReviewAction, { success: I18nKey; error: I18nKey }>
}

export const BACKUP_ITEM_COPY: Record<BackupItemKind, BackupItemCopy> = {
    contact: {
        emptyVisual: 'contacts',
        unnamedKey: i18nKey('cloud_backup.contacts.unnamed'),
        notBackedUpCountKey: i18nKey(
            'cloud_backup.contacts.not_backed_up_count',
        ),
        availableCountKey: i18nKey('cloud_backup.contacts.available_count'),
        reviewTitleKey: i18nKey('cloud_backup.contacts.review_title'),
        reviewActionKey: i18nKey('cloud_backup.contacts.review_action'),
        deviceTitleKey: i18nKey('cloud_backup.contacts.device_title'),
        deviceSubtitleKey: i18nKey('cloud_backup.contacts.device_subtitle'),
        addFromBackupTitleKey: i18nKey(
            'cloud_backup.contacts.add_from_backup_title',
        ),
        addFromBackupSubtitleKey: i18nKey(
            'cloud_backup.contacts.add_from_backup_subtitle',
        ),
        notBackedUpTitleKey: i18nKey(
            'cloud_backup.contacts.not_backed_up_title',
        ),
        notBackedUpSubtitleKey: i18nKey(
            'cloud_backup.contacts.not_backed_up_subtitle',
        ),
        backUpActionKey: i18nKey('cloud_backup.contacts.back_up_action'),
        addActionKey: i18nKey('cloud_backup.contacts.add_action'),
        reviewEmptyTitleKey: i18nKey(
            'cloud_backup.contacts.review_empty_title',
        ),
        reviewEmptyBodyKey: i18nKey('cloud_backup.contacts.review_empty_body'),
        deleteSheetTitleKey: i18nKey(
            'cloud_backup.contacts.delete_sheet_title',
        ),
        deleteSheetBodyKey: i18nKey('cloud_backup.contacts.delete_sheet_body'),
        backUpDeferredKey: i18nKey('cloud_backup.contacts.back_up_deferred'),
        toastKeys: {
            backUp: {
                success: i18nKey('cloud_backup.contacts.back_up_success'),
                error: i18nKey('cloud_backup.contacts.back_up_error'),
            },
            add: {
                success: i18nKey('cloud_backup.contacts.add_success'),
                error: i18nKey('cloud_backup.contacts.add_error'),
            },
            delete: {
                success: i18nKey('cloud_backup.contacts.delete_success'),
                error: i18nKey('cloud_backup.contacts.delete_error'),
            },
        },
    },
    passkey: {
        emptyVisual: 'passkeys',
        unnamedKey: i18nKey('cloud_backup.passkeys.unnamed'),
        notBackedUpCountKey: i18nKey(
            'cloud_backup.passkeys.not_backed_up_count',
        ),
        availableCountKey: i18nKey('cloud_backup.passkeys.available_count'),
        reviewTitleKey: i18nKey('cloud_backup.passkeys.review_title'),
        reviewActionKey: i18nKey('cloud_backup.passkeys.review_action'),
        deviceTitleKey: i18nKey('cloud_backup.passkeys.device_title'),
        deviceSubtitleKey: i18nKey('cloud_backup.passkeys.device_subtitle'),
        addFromBackupTitleKey: i18nKey(
            'cloud_backup.passkeys.add_from_backup_title',
        ),
        addFromBackupSubtitleKey: i18nKey(
            'cloud_backup.passkeys.add_from_backup_subtitle',
        ),
        notBackedUpTitleKey: i18nKey(
            'cloud_backup.passkeys.not_backed_up_title',
        ),
        notBackedUpSubtitleKey: i18nKey(
            'cloud_backup.passkeys.not_backed_up_subtitle',
        ),
        backUpActionKey: i18nKey('cloud_backup.passkeys.back_up_action'),
        addActionKey: i18nKey('cloud_backup.passkeys.add_action'),
        reviewEmptyTitleKey: i18nKey(
            'cloud_backup.passkeys.review_empty_title',
        ),
        reviewEmptyBodyKey: i18nKey('cloud_backup.passkeys.review_empty_body'),
        deleteSheetTitleKey: i18nKey(
            'cloud_backup.passkeys.delete_sheet_title',
        ),
        deleteSheetBodyKey: i18nKey('cloud_backup.passkeys.delete_sheet_body'),
        backUpDeferredKey: i18nKey('cloud_backup.passkeys.back_up_deferred'),
        toastKeys: {
            backUp: {
                success: i18nKey('cloud_backup.passkeys.back_up_success'),
                error: i18nKey('cloud_backup.passkeys.back_up_error'),
            },
            add: {
                success: i18nKey('cloud_backup.passkeys.add_success'),
                error: i18nKey('cloud_backup.passkeys.add_error'),
            },
            delete: {
                success: i18nKey('cloud_backup.passkeys.delete_success'),
                error: i18nKey('cloud_backup.passkeys.delete_error'),
            },
        },
    },
}
