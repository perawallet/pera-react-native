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

import { useCallback } from 'react'
import type WebView from 'react-native-webview'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useToast } from '@hooks/useToast'
import type { BridgeHandler } from './types'
import { useRequiredParams } from './useRequiredParams'

export const useNotifyUserHandler = (
    webview: Nullable<WebView>,
): BridgeHandler => {
    const { showToast } = useToast()
    const hasRequiredParams = useRequiredParams(webview)

    return useCallback(
        (message, security) => {
            if (!hasRequiredParams(['type'], message, security)) {
                return
            }
            if (message.params?.type === 'message') {
                showToast({
                    title: '',
                    body: message.params?.message as string,
                    type: 'info',
                })
            }
            //TODO add haptic (and maybe message.banner) support and maybe sound
        },
        [hasRequiredParams, showToast],
    )
}
