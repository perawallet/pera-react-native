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
import { SubmissionError } from '@perawallet/wallet-core-signing'
import {
    AppError,
    ErrorCategory,
    NoConnectionError,
    getNetworkErrorMessageKeys,
    isExpectedError,
    isPeraNetworkError,
    logger,
    type Maybe,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { isMasterKeyReadError } from '@perawallet/wallet-extension-provider'

export type ErrorCopy = { title: string; body: string }

export type TranslateFn = (
    key: string,
    params?: Record<string, unknown>,
) => string

export type NodeErrorMessageFn = (err: unknown) => Optional<ErrorCopy>

/**
 * Errors declare a body key, not a title. Titles come from the category so a
 * new error never has to invent one — `metadata.titleKey` is the opt-out, for
 * errors specific enough to name the situation themselves.
 *
 * Exhaustive `Record` on purpose: adding an `ErrorCategory` is a compile error
 * until someone classifies it here.
 */
export const TITLE_KEY_BY_CATEGORY: Record<ErrorCategory, I18nKey> = {
    [ErrorCategory.ACCOUNTS]: i18nKey('errors.account.title'),
    [ErrorCategory.KMS]: i18nKey('errors.account.title'),
    [ErrorCategory.TRANSACTIONS]: i18nKey('errors.transaction.title'),
    [ErrorCategory.BLOCKCHAIN]: i18nKey('errors.transaction.title'),
    [ErrorCategory.ASSETS]: i18nKey('errors.general.title'),
    [ErrorCategory.NETWORK]: i18nKey('errors.general.title'),
    [ErrorCategory.STAKING]: i18nKey('errors.general.title'),
    [ErrorCategory.STORAGE]: i18nKey('errors.general.title'),
    [ErrorCategory.UNKNOWN]: i18nKey('errors.general.title'),
    [ErrorCategory.VALIDATION]: i18nKey('errors.general.title'),
    [ErrorCategory.WALLETCONNECT]: i18nKey('errors.general.title'),
    [ErrorCategory.CONNECTIONS]: i18nKey('errors.general.title'),
}

// An offline or timed-out request has no bespoke copy by design; the request
// layer already accounted for it. Reporting it here would fire a second event
// for every failure the severity policy just suppressed.
const logGenericBannerFallback = (
    error: unknown,
    context: { message: string; code?: string | number },
): void => {
    if (isExpectedError(error)) {
        logger.debug('Expected error shown as generic banner', context)
        return
    }
    logger.error('Unrecognized error shown as generic banner', context)
}

const NAMED_CODE = /^[a-z][a-z_./-]{0,39}$/i
const MAX_NUMERIC_CODE = 99_999

// The text of a thrown value can quote an address or what the user typed, so
// only its type and a code that cannot hold either reach the report.
const describeThrownValue = (
    value: unknown,
): { message: string; code?: string | number } => {
    const message = `Thrown ${value === null ? 'null' : typeof value}`
    const code = (value as Maybe<{ code?: unknown }>)?.code
    const isSafeCode =
        typeof code === 'number'
            ? Math.abs(code) <= MAX_NUMERIC_CODE
            : typeof code === 'string' && NAMED_CODE.test(code)
    return isSafeCode ? { message, code: code as string | number } : { message }
}

/**
 * Branch order is load-bearing: PeraNetworkError and NoConnectionError are
 * AppError subclasses, so they must be tested before the AppError branch.
 */
export const resolveErrorCopy = (
    error: unknown,
    t: TranslateFn,
    fallbackTitle: Optional<string>,
    getNodeErrorMessage: NodeErrorMessageFn,
): ErrorCopy => {
    if (isPeraNetworkError(error)) {
        const { titleKey, bodyKey } = getNetworkErrorMessageKeys(error)
        const title =
            error.kind === 'unknown'
                ? (fallbackTitle ?? t(titleKey))
                : t(titleKey)
        return { title, body: t(bodyKey) }
    }

    // The chain describes only what its node raised, and nothing for any other
    // AppError, so the branches below keep their meaning. An unrecognised plain
    // Error is left to the caller's copy.
    const nodeCopy = getNodeErrorMessage(error)
    if (nodeCopy) {
        return nodeCopy
    }

    // Before the AppError branch: SubmissionError is an AppError subclass and
    // would otherwise lose its structured algod copy to the generic banner.
    if (error instanceof SubmissionError) {
        // No node verdict and chain verification came up empty — the
        // transaction may still have landed, so neither "failed" nor
        // "no connection" is honest here.
        if (error.classification === 'unknown-outcome') {
            return {
                title: t('errors.submission.unknown_outcome.title'),
                body: t('errors.submission.unknown_outcome.body'),
            }
        }
        return (
            getNodeErrorMessage(error.nodeError) ?? {
                title: fallbackTitle ?? t('errors.general.title'),
                body: t('errors.general.body'),
            }
        )
    }

    if (error instanceof NoConnectionError) {
        const { titleKey, bodyKey } = getNetworkErrorMessageKeys(error)
        return { title: t(titleKey), body: t(bodyKey) }
    }

    if (error instanceof AppError) {
        const { messageKey, titleKey, params, category } = error.metadata
        if (messageKey) {
            return {
                title: titleKey
                    ? t(titleKey)
                    : (fallbackTitle ?? t(TITLE_KEY_BY_CATEGORY[category])),
                body: t(messageKey, params),
            }
        }
        // No declared key means the error is internal; `message` is log-only.
        return {
            title: fallbackTitle ?? t('errors.general.title'),
            body: t('errors.general.body'),
        }
    }

    // The launch keystore screen reports the key's state; in a flow, relaunching runs that check.
    if (isMasterKeyReadError(error)) {
        return {
            title: fallbackTitle ?? t(TITLE_KEY_BY_CATEGORY[ErrorCategory.KMS]),
            body: t('errors.kms.master_key_unreadable'),
        }
    }

    if (error instanceof Error) {
        logGenericBannerFallback(error, { message: error.message })
        return {
            title: fallbackTitle ?? t('errors.general.title'),
            body: t('errors.general.body'),
        }
    }

    logGenericBannerFallback(error, describeThrownValue(error))
    return {
        title: fallbackTitle ?? t('errors.general.title'),
        body: t('errors.general.body'),
    }
}
