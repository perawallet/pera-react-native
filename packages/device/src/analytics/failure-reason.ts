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
    isConnectivityError,
    isPeraNetworkError,
    isPeraServiceUnavailableError,
} from '@perawallet/wallet-core-shared'
import type { EventValue } from './catalog'

export type FailureReason = EventValue<'onboarding_fail', 'reason'>

export const failureReasonOf = (error: unknown): FailureReason => {
    if (
        isConnectivityError(error) ||
        (isPeraNetworkError(error) && error.kind === 'timeout')
    ) {
        return 'network'
    }
    return isPeraNetworkError(error) || isPeraServiceUnavailableError(error)
        ? 'server'
        : 'unknown'
}
