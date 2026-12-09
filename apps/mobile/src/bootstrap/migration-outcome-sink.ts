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

import { setMigrationOutcomeSink } from '@perawallet/wallet-core-shared'
import { createMigrationOutcomeSink } from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'

/** Shared by the native bootstrap and the web shell; call once `provider.initialize()` has resolved. */
export const bindMigrationOutcomeSink = (): void => {
    const { crashReporting, analytics } = getProvider()
    setMigrationOutcomeSink(
        createMigrationOutcomeSink(crashReporting, analytics),
    )
}
