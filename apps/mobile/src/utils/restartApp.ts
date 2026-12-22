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

import { reloadAppAsync } from 'expo'
import { logger } from '@perawallet/wallet-core-shared'

/**
 * Restarts the JavaScript side of the app. The way out of a native call that
 * never returns: iOS serves every Keychain call from one serial queue, so
 * repeating the call in the same runtime only waits behind the stuck one.
 */
export const restartApp = (): void => {
    reloadAppAsync('Restart after a stalled native call').catch(error =>
        logger.error('App restart failed', { error }),
    )
}
