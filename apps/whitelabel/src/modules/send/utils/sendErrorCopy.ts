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
import { AppError, describeNodeError } from '@perawallet/wallet-core-shared'
import { SubmissionError } from '@perawallet/wallet-core-signing'

export type SendErrorCopy = {
    title: I18nKey
    body: I18nKey
    params?: Record<string, unknown>
}

export const FEE_CHANGED_COPY: SendErrorCopy = {
    title: i18nKey('errors.transaction.fee_above_shown.title'),
    body: i18nKey('errors.transaction.fee_above_shown.body'),
}

const FAILED_COPY: SendErrorCopy = {
    title: i18nKey('send.errors.failed_title'),
    body: i18nKey('send.errors.failed_body'),
}

// i18n interpolation doesn't accept bigint.
const toInterpolationParams = (
    params: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
    Object.fromEntries(
        Object.entries(params).map(([key, value]) => [
            key,
            typeof value === 'bigint' ? value.toString() : value,
        ]),
    )

/** A trimmed copy of mobile's resolveErrorCopy, for the failures a send can end in. */
export const sendErrorCopyOf = (error: unknown): SendErrorCopy => {
    // The transaction may still have landed, so neither "failed" nor "offline" is honest.
    if (
        error instanceof SubmissionError &&
        error.classification === 'unknown-outcome'
    ) {
        return {
            title: i18nKey('send.errors.unknown_outcome_title'),
            body: i18nKey('send.errors.unknown_outcome_body'),
        }
    }
    const nodeCopy = describeNodeError(
        error instanceof SubmissionError ? error.nodeError : error,
    )
    if (nodeCopy) {
        return {
            title: nodeCopy.titleKey,
            body: nodeCopy.bodyKey,
            params: toInterpolationParams(nodeCopy.params),
        }
    }
    if (error instanceof AppError && error.metadata.messageKey) {
        return {
            title: error.metadata.titleKey ?? FAILED_COPY.title,
            body: error.metadata.messageKey,
            params: error.metadata.params,
        }
    }
    return FAILED_COPY
}
