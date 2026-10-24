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

import ErrorBoundary from 'react-native-error-boundary'
import { logger } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useWatchActionHandler } from '../../hooks/useWatchActionHandler'
import { useWatchQueriesFollowUpstream } from '../../hooks/useWatchQueriesFollowUpstream'
import { useWatchStateSync } from '../../hooks/useWatchStateSync'

const WatchSync = () => {
    useWatchStateSync()
    useWatchQueriesFollowUpstream()
    useWatchActionHandler()
    return null
}

// The watch is a mirror: after a crash it stays quiet until the next launch,
// with nothing on the phone's screen.
const NoFallback = () => null

const handleWatchError = (error: Error) => {
    logger.error('Watch: the watch host crashed', { error })
}

/** Renders nothing; mounts the watch work only where a watch can pair. */
export const WatchHost = () => {
    if (!getProvider().watch.isSupported()) return null
    return (
        <ErrorBoundary
            onError={handleWatchError}
            FallbackComponent={NoFallback}
        >
            <WatchSync />
        </ErrorBoundary>
    )
}
