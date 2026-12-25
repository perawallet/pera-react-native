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
import { type RouteProp, useRoute } from '@react-navigation/native'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    ImportResultView,
    type ImportResultCopy,
} from '@modules/onboarding/components/ImportResultView'
import { usePeraWebImportFlowStore } from '@modules/onboarding/hooks'
import type { OnboardingStackParamList } from '../../routes/types'

const COPY: ImportResultCopy = {
    successTitle: i18nKey('onboarding.pera_web_import.result.success_title'),
    successBody: i18nKey('onboarding.pera_web_import.result.success_body'),
    partialTitle: i18nKey('onboarding.pera_web_import.result.partial_title'),
    partialBody: i18nKey('onboarding.pera_web_import.result.partial_body'),
    nothingNewTitle: i18nKey(
        'onboarding.pera_web_import.result.nothing_new_title',
    ),
    nothingNewBody: i18nKey(
        'onboarding.pera_web_import.result.nothing_new_body',
    ),
    failedTitle: i18nKey('onboarding.pera_web_import.result.failed_title'),
    failedBody: i18nKey('onboarding.pera_web_import.result.failed_body'),
    importedCount: i18nKey('onboarding.pera_web_import.result.imported_count'),
    skippedCount: i18nKey('onboarding.pera_web_import.result.skipped_count'),
    failedCount: i18nKey('onboarding.pera_web_import.result.failed_count'),
    done: i18nKey('onboarding.pera_web_import.result.done'),
}

export const PeraWebImportResultScreen = () => {
    const { params } =
        useRoute<RouteProp<OnboardingStackParamList, 'PeraWebImportResult'>>()
    const reset = usePeraWebImportFlowStore(state => state.reset)

    return (
        <ImportResultView
            copy={COPY}
            importedCount={params?.importedCount ?? 0}
            skippedDuplicateCount={params?.skippedDuplicateCount ?? 0}
            failedCount={params?.failedCount ?? 0}
            onReset={reset}
            testID='pera_web_import_result'
        />
    )
}
