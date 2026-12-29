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

import { useCallback, useEffect, useMemo } from 'react'
import type { PWResultViewVariant } from '@components/core'
import { useHaptics } from '@hooks/useHaptics'
import { useLanguage } from '@hooks/useLanguage'
import { useExitAccountFlow } from '@modules/onboarding/hooks'
import type { I18nKey } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'

export type ImportResultCopy = Record<
    | 'successTitle'
    | 'successBody'
    | 'partialTitle'
    | 'partialBody'
    | 'nothingNewTitle'
    | 'nothingNewBody'
    | 'failedTitle'
    | 'failedBody'
    | 'importedCount'
    | 'skippedCount'
    | 'failedCount'
    | 'done',
    I18nKey
>

export type UseImportResultViewParams = {
    copy: ImportResultCopy
    importedCount: number
    skippedDuplicateCount: number
    failedCount: number
    /** Wipes the flow's store, decrypted seeds included, before the user leaves. */
    onReset: () => void
}

type UseImportResultViewResult = {
    variant: PWResultViewVariant
    title: string
    body: Optional<string>
    handleDone: () => void
}

export const useImportResultView = ({
    copy,
    importedCount,
    skippedDuplicateCount,
    failedCount,
    onReset,
}: UseImportResultViewParams): UseImportResultViewResult => {
    const { t } = useLanguage()
    const { exitAccountFlow, exitFailedAccountFlow } = useExitAccountFlow()
    const haptics = useHaptics()

    const { variant, title, body } = useMemo<{
        variant: PWResultViewVariant
        title: string
        body: Optional<string>
    }>(() => {
        if (importedCount > 0 && failedCount === 0) {
            return {
                variant: 'success',
                title: t(copy.successTitle),
                body: t(copy.successBody, {
                    count: importedCount,
                }),
            }
        }
        if (importedCount > 0 && failedCount > 0) {
            return {
                variant: 'warning',
                title: t(copy.partialTitle),
                body: t(copy.partialBody),
            }
        }
        if (skippedDuplicateCount > 0) {
            return {
                variant: 'warning',
                title: t(copy.nothingNewTitle),
                body: t(
                    failedCount > 0 ? copy.partialBody : copy.nothingNewBody,
                ),
            }
        }
        return {
            variant: 'error',
            title: t(copy.failedTitle),
            body: t(copy.failedBody),
        }
    }, [importedCount, skippedDuplicateCount, failedCount, copy, t])

    useEffect(() => {
        if (variant === 'success') haptics.success()
    }, [variant, haptics])

    const handleDone = useCallback(() => {
        onReset()
        // The extension's scan tab announces success on the normal exit.
        const isFailure =
            variant === 'error' || (importedCount === 0 && failedCount > 0)
        if (isFailure) exitFailedAccountFlow()
        else exitAccountFlow()
    }, [
        onReset,
        variant,
        importedCount,
        failedCount,
        exitAccountFlow,
        exitFailedAccountFlow,
    ])

    return {
        variant,
        title,
        body,
        handleDone,
    }
}
