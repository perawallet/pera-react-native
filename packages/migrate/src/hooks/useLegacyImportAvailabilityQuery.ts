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
import {
    RemoteConfigKeys,
    useRemoteConfigBooleanValue,
} from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { hasPendingLegacyImport } from '../migrate/stepVersions'

const LEGACY_IMPORT_AVAILABILITY_KEY = [
    'migration',
    'legacy-import-availability',
] as const

export type UseLegacyImportAvailabilityQueryResult = {
    isImportAvailable: boolean
}

/**
 * Pera 6 data still on the device with an import step owed. The wipe flag
 * defaults off, so legacy data outlives a complete import; counting only
 * pending steps keeps migrated users from seeing an entry that does nothing.
 */
export const useLegacyImportAvailabilityQuery =
    (): UseLegacyImportAvailabilityQueryResult => {
        const isEnabled = useRemoteConfigBooleanValue(
            RemoteConfigKeys.pera_7_migration,
            false,
        )
        const { data } = useQuery({
            queryKey: LEGACY_IMPORT_AVAILABILITY_KEY,
            queryFn: () => hasPendingLegacyImport(getProvider().migration),
            enabled: isEnabled,
            // The answer flips when an import completes, so never serve a cached one.
            staleTime: 0,
            gcTime: 0,
        })
        return { isImportAvailable: isEnabled && (data ?? false) }
    }
