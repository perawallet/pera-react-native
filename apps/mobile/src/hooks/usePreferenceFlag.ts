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
import { usePreferences } from '@perawallet/wallet-core-settings'

export type UsePreferenceFlagResult = {
    isSet: boolean
    set: () => void
}

/** A "seen once" or "accepted once" preference: unset until `set`, then true. */
export const usePreferenceFlag = (key: string): UsePreferenceFlagResult => {
    const { getPreference, setPreference } = usePreferences()

    const set = useCallback(() => {
        setPreference(key, true)
    }, [key, setPreference])

    return { isSet: !!getPreference(key), set }
}
