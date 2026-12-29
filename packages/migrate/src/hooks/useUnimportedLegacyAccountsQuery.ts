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

import { useQuery } from '@tanstack/react-query'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { hasUnimportedLegacyAccounts } from '../migrate/stepVersions'

const UNIMPORTED_LEGACY_ACCOUNTS_KEY = [
    'migration',
    'unimported-legacy-accounts',
] as const

export type UseUnimportedLegacyAccountsQueryResult = {
    mayHaveUnimportedAccounts: boolean
}

/**
 * Whether a full wipe would delete Pera 6 accounts this app never imported.
 * It ignores the import's remote flag, because the wipe does too, and says yes
 * until the device has answered or when it can't be read.
 */
export const useUnimportedLegacyAccountsQuery =
    (): UseUnimportedLegacyAccountsQueryResult => {
        const { data } = useQuery({
            queryKey: UNIMPORTED_LEGACY_ACCOUNTS_KEY,
            queryFn: () => hasUnimportedLegacyAccounts(getProvider().migration),
            // The answer flips when an import completes, so never serve a cached one.
            staleTime: 0,
            gcTime: 0,
            // Reads this device only, so being offline must not pause it.
            networkMode: 'always',
            retry: false,
        })
        return { mayHaveUnimportedAccounts: data ?? true }
    }
