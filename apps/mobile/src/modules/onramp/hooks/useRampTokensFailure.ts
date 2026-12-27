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

import type {
    UseRampDestinationsQueryResult,
    UseRampSourcesQueryResult,
} from '@perawallet/wallet-core-onramp'
import { isIntegrityRequiredError } from '@perawallet/wallet-core-shared'
import { useNetworkStatus } from '@modules/network'

export type RampTokensFailure = {
    isOffline: boolean
    isError: boolean
    isIntegrityBlocked: boolean
    onRetry: () => void
}

/** Why a token list has nothing to show, as `OfflineTolerantView` takes it; all false once it loaded tokens. */
export const useRampTokensFailure = ({
    data,
    isError,
    error,
    fetchStatus,
    refetch,
}:
    | UseRampDestinationsQueryResult
    | UseRampSourcesQueryResult): RampTokensFailure => {
    const { hasInternet } = useNetworkStatus()
    const hasNothing = data.length === 0

    return {
        isOffline:
            hasNothing &&
            (fetchStatus === 'paused' || (isError && !hasInternet)),
        isError: hasNothing && isError,
        isIntegrityBlocked:
            hasNothing && isError && isIntegrityRequiredError(error),
        onRetry: () => void refetch(),
    }
}
