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

import { requireOptionalNativeModule } from 'expo'
import { withTimeout } from '@perawallet/wallet-core-shared'
import type { WebViewDataService } from '@perawallet/wallet-extension-platform'

// Nobody may be kept waiting on a wipe if the platform never answers.
const CLEAR_TIMEOUT_MS = 5000

interface NativeWebViewData {
    clearWebViewData(): Promise<void>
}

export class RNWebViewDataService implements WebViewDataService {
    async clear(): Promise<void> {
        const native = requireOptionalNativeModule<NativeWebViewData>(
            'PeraKeyValueIntegrity',
        )
        if (!native) throw new Error('PeraKeyValueIntegrity is missing')
        await withTimeout(
            native.clearWebViewData(),
            CLEAR_TIMEOUT_MS,
            'Clearing the WebView data',
        )
    }
}
