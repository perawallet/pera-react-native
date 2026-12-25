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

import { useSecurityStore } from './store'

/**
 * Asks for a new PIN at the next launch, for a wallet whose PIN record can't be
 * opened any more. Returns whether that was stored: the store drops a write
 * silently when its saved data couldn't be read, and the wallet would then open
 * without any PIN.
 */
export const oweNewPin = (): boolean => {
    useSecurityStore.getState().oweLegacyPinImport()
    const { name, storage } = useSecurityStore.persist.getOptions()
    const stored = name ? storage?.getItem(name) : undefined
    if (!stored || stored instanceof Promise) return false
    return (
        (stored.state as { legacyPinImport?: unknown }).legacyPinImport ===
        'owed'
    )
}
