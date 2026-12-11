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

import { useEffect, useRef } from 'react'
import {
    isLegacyWipeAllowed,
    wipeMigratedLegacyData,
} from '@perawallet/wallet-core-migrate'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

// Housekeeping, so it stays out of the way: the wipe reads the whole Pera 6
// payload and walks the Keychain on the native queue every Expo module shares,
// where it would hold up the unlock prompt and the first reads after launch.
// The timer restarts with each unlock and doesn't run in the background, so
// this has to fit inside a short check-the-balance session, or the store
// would never go for someone who only ever opens the app briefly.
const LEGACY_WIPE_DELAY_MS = 10_000

export type UseLegacyDataWipeArgs = {
    isEnabled: boolean
    /** Wait after the app is unlocked and the migration gate is clear. */
    delayMs?: number
}

// Fires once per session, a while after the migration gate clears and the app
// is unlocked, including after a migration that finishes in this session.
export const useLegacyDataWipe = ({
    isEnabled,
    delayMs = LEGACY_WIPE_DELAY_MS,
}: UseLegacyDataWipeArgs) => {
    const hasRunRef = useRef(false)
    const isAppLockActive = useSecurityStore(state => state.isAppLockActive)

    useEffect(() => {
        if (!isEnabled || isAppLockActive || hasRunRef.current) return
        const timer = setTimeout(() => {
            // Read when the timer fires, not at mount: remote config can finish
            // fetching during the delay.
            if (!isLegacyWipeAllowed()) return
            hasRunRef.current = true
            void wipeMigratedLegacyData(
                getProvider().migration,
                ALGORAND_CHAIN_ID,
            )
        }, delayMs)
        return () => clearTimeout(timer)
    }, [isEnabled, isAppLockActive, delayMs])
}
