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
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import { brand } from '../../../brand'

/** Persisted key (settings `preferences` bag) for the last accepted T&C version. */
export const ACCEPTED_TERMS_VERSION_KEY = 'acceptedTermsVersion'

export type UseTermsAcceptanceResult = {
    /** True until the user accepts the brand's current terms version. */
    needsAcceptance: boolean
    accept: () => void
}

/** Raising `termsVersion` in a brand build re-prompts every existing user. */
export const useTermsAcceptance = (): UseTermsAcceptanceResult => {
    const acceptedVersion = useSettingsStore(
        state => state.preferences[ACCEPTED_TERMS_VERSION_KEY],
    )
    const setPreference = useSettingsStore(state => state.setPreference)

    const accept = useCallback(() => {
        setPreference(ACCEPTED_TERMS_VERSION_KEY, brand.termsVersion)
    }, [setPreference])

    return {
        needsAcceptance: acceptedVersion !== brand.termsVersion,
        accept,
    }
}
