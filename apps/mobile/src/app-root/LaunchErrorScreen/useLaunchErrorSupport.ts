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

import { useCallback, useState } from 'react'
import { Linking } from 'react-native'
import { config } from '@perawallet/wallet-core-config'

type UseLaunchErrorSupportResult = {
    openSupport: () => void
    /** Set when the system could not open the support url, so the screen can show the address instead. */
    hasOpenFailed: boolean
}

// Runs with no providers mounted (no toast, navigation, webview or remote
// config), so it uses the static config URL and the system browser.
export const useLaunchErrorSupport = (): UseLaunchErrorSupportResult => {
    const [hasOpenFailed, setHasOpenFailed] = useState(false)

    const openSupport = useCallback(() => {
        setHasOpenFailed(false)
        // oxlint-disable-next-line pera/no-unvalidated-open-url -- static config.supportBaseUrl
        Linking.openURL(config.supportBaseUrl).catch(() => {
            setHasOpenFailed(true)
        })
    }, [])

    return { openSupport, hasOpenFailed }
}
