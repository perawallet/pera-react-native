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

import {
    isPeraNetworkError,
    logger,
    toError,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { IntegrityTokenMissingError } from '../errors'
import { getValidIntegrityToken } from './getValidIntegrityToken'

/** One failed attestation is often a blip; this many in a row is reported. */
export const MISSING_TOKEN_REPORT_STREAK = 2

let hasReported = false

const readReason = (error: unknown, nativeCode: Optional<string>): string => {
    if (nativeCode) return nativeCode
    if (!isPeraNetworkError(error)) return 'unknown'
    if (error.backendCode) return error.backendCode
    return error.status === undefined ? 'unknown' : `http_${error.status}`
}

/** Reports, once per launch, that guarded routes are down because no token could be minted. */
export const reportMissingIntegrityToken = ({
    error,
    nativeCode,
    failureStreak,
}: {
    error: unknown
    nativeCode: Optional<string>
    failureStreak: number
}): void => {
    if (
        hasReported ||
        failureStreak < MISSING_TOKEN_REPORT_STREAK ||
        getValidIntegrityToken() !== null
    ) {
        return
    }
    hasReported = true
    logger.error(
        new IntegrityTokenMissingError(toError(error)),
        {
            step: 'registerAppIntegrity',
            reason: readReason(error, nativeCode),
            failureStreak,
        },
        // A 429 or 5xx cause would otherwise downgrade this to expected.
        { force: true },
    )
}
