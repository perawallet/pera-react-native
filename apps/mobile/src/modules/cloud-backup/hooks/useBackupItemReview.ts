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

import { useCallback, useMemo } from 'react'
import {
    backupBusyItemKey,
    useBackupReviewActionMutation,
    useBackupSyncActivityStore,
} from '@perawallet/wallet-core-backup'
import {
    NoConnectionError,
    logger,
    toError,
} from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useErrorToast } from '@hooks/useErrorToast'
import { BACKUP_ITEM_COPY, type BackupItemKind } from '../constants/backupItems'

export type UseBackupItemReviewParams<Item> = {
    kind: BackupItemKind
    items: Item[]
    /** Pass a module-level function: a new one each render refilters the items. */
    getId: (item: Item) => string
    backedUpIds: ReadonlySet<string>
    notBackedUpIds: readonly string[]
}

export type UseBackupItemReviewResult<Item> = {
    backedUpItems: Item[]
    notBackedUpItems: Item[]
    isBackedUp: (id: string) => boolean
    /** True while a review action on this row is queued or running, even
     *  one started before the screen was last opened. */
    isBusy: (id: string) => boolean
    backUp: (id: string) => void
    addFromBackup: (id: string) => void
    deleteFromBackup: (id: string) => void
}

export const useBackupItemReview = <Item>({
    kind,
    items,
    getId,
    backedUpIds,
    notBackedUpIds,
}: UseBackupItemReviewParams<Item>): UseBackupItemReviewResult<Item> => {
    const { t } = useLanguage()
    const { showToast, errorToast } = useToast()
    const { showError } = useErrorToast()
    const busyItems = useBackupSyncActivityStore(state => state.busyItems)
    const { toastKeys, backUpDeferredKey } = BACKUP_ITEM_COPY[kind]

    const { mutate } = useBackupReviewActionMutation(kind, {
        onSuccess: (result, { action }) => {
            showToast(
                result === 'deferred'
                    ? { title: t(backUpDeferredKey), body: '', type: 'info' }
                    : {
                          title: t(toastKeys[action].success),
                          body: '',
                          type: 'success',
                      },
            )
        },
        onError: (error, { action, id }) => {
            logger.warn('useBackupItemReview: review action failed', {
                kind,
                action,
                id,
                error: toError(error).message,
            })
            if (error instanceof NoConnectionError) {
                showError(error)
                return
            }
            errorToast(t(toastKeys[action].error), '')
        },
    })

    const notBackedUp = useMemo(() => new Set(notBackedUpIds), [notBackedUpIds])

    return {
        backedUpItems: useMemo(
            () => items.filter(item => backedUpIds.has(getId(item))),
            [items, getId, backedUpIds],
        ),
        notBackedUpItems: useMemo(
            () => items.filter(item => notBackedUp.has(getId(item))),
            [items, getId, notBackedUp],
        ),
        isBackedUp: useCallback(
            (id: string) => backedUpIds.has(id),
            [backedUpIds],
        ),
        isBusy: useCallback(
            (id: string) => busyItems.includes(backupBusyItemKey(kind, id)),
            [busyItems, kind],
        ),
        backUp: useCallback(
            (id: string) => mutate({ action: 'backUp', id }),
            [mutate],
        ),
        addFromBackup: useCallback(
            (id: string) => mutate({ action: 'add', id }),
            [mutate],
        ),
        deleteFromBackup: useCallback(
            (id: string) => mutate({ action: 'delete', id }),
            [mutate],
        ),
    }
}
